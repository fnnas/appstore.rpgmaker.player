import { formatMessage, normalizeLocale } from "./locale.js";

const catalogs = new Map();
const bindings = new WeakMap();
const languageEvents = new EventTarget();
const staticAttributes = ["textContent", "title", "aria-label", "placeholder"];
let locale = "en";
let catalog = {};
let change = 0;
let followsPlatform = false;
const preferred = new URLSearchParams(location.search).get("lang");

export const currentLocale = () => locale;
export const currentCatalog = () => catalog;
export const t = (key, values) => formatMessage(catalog, key, values);
export const onLocaleChange = listener => languageEvents.addEventListener("change", listener);

function write(element, property, value) {
  if (property === "aria-label") element.setAttribute(property, value);
  else element[property] = value;
}

export function localize(element, property, key, values) {
  const value = t(key, values);
  let properties = bindings.get(element);
  if (!properties) {
    properties = new Map();
    bindings.set(element, properties);
    element.setAttribute("data-localized", "");
  }
  // Keep the label's text node separate from any controls appended to it.
  const textNode = property === "textContent" ? document.createTextNode(value) : null;
  if (textNode && element.childElementCount) {
    for (const child of element.childNodes) if (child.nodeType === Node.TEXT_NODE) child.data = "";
    element.prepend(textNode);
  } else if (textNode) element.replaceChildren(textNode);
  else write(element, property, value);
  properties.set(property, { textNode, key, values, value });
  return element;
}

function repaint() {
  for (const element of document.querySelectorAll("[data-i18n],[data-i18n-title],[data-i18n-aria-label],[data-i18n-placeholder]")) {
    for (const property of staticAttributes) {
      const attribute = property === "textContent" ? "data-i18n" : `data-i18n-${property}`;
      const key = element.getAttribute(attribute);
      if (key !== null && !bindings.get(element)?.has(property)) write(element, property, t(key));
    }
  }
  for (const element of document.querySelectorAll("[data-localized]")) {
    for (const [property, binding] of bindings.get(element) || []) {
      const { textNode, key, values, value } = binding;
      const current = textNode ? textNode.data : property === "aria-label" ? element.getAttribute(property) : element[property];
      if (current !== value || (textNode && textNode.parentNode !== element)) continue;
      binding.value = t(key, values);
      if (textNode) textNode.data = binding.value;
      else write(element, property, binding.value);
    }
  }
}

function load(next) {
  if (catalogs.has(next)) return catalogs.get(next);
  const request = fetch(new URL(`./locales/${next}.json`, import.meta.url)).then(response => {
    if (!response.ok) throw new Error(`Locale ${next}: ${response.status}`);
    return response.json();
  }).catch(error => { catalogs.delete(next); throw error; });
  catalogs.set(next, request);
  return request;
}

async function useLocale(next) {
  const version = ++change;
  let messages;
  try { messages = await load(next); }
  catch {
    next = "en";
    try { messages = await load(next); }
    catch { next = "zh-CN"; messages = {}; }
  }
  if (version !== change) return;
  locale = next;
  catalog = messages;
  document.documentElement.lang = next;
  repaint();
  languageEvents.dispatchEvent(new Event("change"));
}

function browserLocale() {
  return normalizeLocale(preferred) || (navigator.languages?.length ? navigator.languages : [navigator.language])
    .map(normalizeLocale).find(Boolean) || "en";
}

export async function followPlatform(sdk) {
  if (sdk.isStandaloneWeb || typeof sdk.getPlatformConfig !== "function") return;
  const receive = language => {
    if (typeof language !== "string" || !language.trim()) return false;
    followsPlatform = true;
    void useLocale(normalizeLocale(language) || "en");
    return true;
  };
  let receivedLanguage = false;
  if (sdk.isWeb && typeof sdk.$on === "function") {
    void sdk.$on("os/language", language => { if (receive(language)) receivedLanguage = true; }).catch(() => {});
  }
  const settings = await sdk.getPlatformConfig();
  if (!receivedLanguage) receive(settings?.language) || receive(settings?.systemLanguage);
}

window.addEventListener("languagechange", () => { if (!followsPlatform) void useLocale(browserLocale()); });
await useLocale(browserLocale());
