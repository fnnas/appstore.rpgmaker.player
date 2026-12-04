import path from "node:path";
import { AppError } from "./files.js";
import { createDialogueTextTools } from "./public/dialogue-text.js";
import { createPluginDialogueTools } from "./plugin-dialogue.js";

const documents = /^(Actors|Classes|CommonEvents|Enemies|Items|MapInfos|Map\d+|Skills|States|System|Troops|Weapons|Armors)\.json$/;
const displayFields = ["name", "nickname", "description", "profile", "message1", "message2", "message3", "message4"];
const textBudget = 2 * 1024 * 1024;
const documentBudget = 32 * 1024 * 1024;
const dialogue = createDialogueTextTools();
const pluginDialogue = createPluginDialogueTools();

export async function extractGameText(game, scope, cursor) {
  if (cursor !== null && !/^\d{1,7}:\d{1,7}$/.test(cursor)) throw new AppError("translation-format");
  const [startFile, startText] = cursor === null ? [0, 0] : cursor.split(":").map(Number);
  const directory = path.join(game.root, "data");
  const files = (await scope.list(directory)).filter(file => file.isFile() && documents.test(file.name))
    .sort((first, second) => first.name.localeCompare(second.name))
    .map(file => ({ name: file.name, location: path.join(directory, file.name) }));
  const talkDirectory = path.join(game.root, "js", "plugins", "data", "talk");
  const talkFiles = (await scope.list(talkDirectory)).filter(file => file.isFile() && pluginDialogue.fileName.test(file.name))
    .sort((first, second) => first.name.localeCompare(second.name));
  files.push(...talkFiles.map(file => ({ name: file.name, location: path.join(talkDirectory, file.name), tsv: true })));
  const plugins = await scope.optional(path.join(game.root, "js", "plugins.js"), 2 * 1024 * 1024);
  const externMessage = plugins && pluginDialogue.externMessageFile(new TextDecoder().decode(plugins));
  if (externMessage) files.push({ location: path.join(game.root, externMessage), externalMessage: true });
  const entries = new Set();
  const decoder = new TextDecoder();
  let fileTexts;
  let size = 0;
  let limited = false;
  let nextCursor = null;

  function collect(value) {
    if (typeof value !== "string" || value.length > 4096) return;
    const { body } = dialogue.split(value);
    if (/\p{L}/u.test(body)) fileTexts.add(body);
  }

  function collectTerms(value, depth = 0) {
    if (typeof value === "string") collect(value);
    else if (value && typeof value === "object" && depth < 8) {
      for (const term of Object.values(value)) collectTerms(term, depth + 1);
    }
  }

  function collectCommands(list) {
    dialogue.visitCommands(list, collect, collect);
  }

  function collectDocument(data, name) {
    if (name === "System.json") {
      collect(data?.gameTitle);
      collect(data?.currencyUnit);
      collectTerms(data?.terms);
      for (const group of [data?.armorTypes, data?.equipTypes, data?.skillTypes, data?.weaponTypes]) collectTerms(group);
    }
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (!entry) continue;
        displayFields.forEach(field => collect(entry[field]));
        collectCommands(entry.list);
        for (const page of Array.isArray(entry.pages) ? entry.pages : []) collectCommands(page?.list);
      }
    }
    collect(data?.displayName);
    if (Array.isArray(data?.events)) {
      for (const event of data.events) {
        for (const page of Array.isArray(event?.pages) ? event.pages : []) collectCommands(page?.list);
      }
    }
  }

  let read = 0;
  let bytesRead = 0;
  for (let fileIndex = startFile; fileIndex < files.length; fileIndex++) {
    if (entries.size >= 2500 || bytesRead >= documentBudget) {
      nextCursor = `${fileIndex}:0`;
      break;
    }
    const file = files[fileIndex];
    const content = await scope.optional(file.location, file.tsv || file.externalMessage ? pluginDialogue.limit : documentBudget);
    if (!content) { limited = true; continue; }
    bytesRead += content.byteLength;
    fileTexts = new Set();
    if (file.externalMessage) {
      if (!pluginDialogue.visitExternMessage(pluginDialogue.decodeCsv(content), collect)) { limited = true; continue; }
    } else if (file.tsv) {
      if (!pluginDialogue.visit(decoder.decode(content), collect)) { limited = true; continue; }
    } else {
      let data;
      try { data = JSON.parse(decoder.decode(content)); }
      catch { limited = true; continue; }
      collectDocument(data, file.name);
    }
    read++;
    let textIndex = 0;
    for (const text of fileTexts) {
      if (fileIndex === startFile && textIndex < startText) { textIndex++; continue; }
      if (!entries.has(text)) {
        const bytes = Buffer.byteLength(text);
        if (entries.size >= 2500 || size + bytes > textBudget) {
          nextCursor = `${fileIndex}:${textIndex}`;
          break;
        }
        size += bytes;
        entries.add(text);
      }
      textIndex++;
    }
    if (nextCursor) break;
  }
  return { texts: [...entries], files: read, limited, nextCursor };
}
