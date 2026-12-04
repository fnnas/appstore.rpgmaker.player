import { localize } from "./ui-language.js";
import TrimApp from "./trim-web-app.js";

const result = new TrimApp().parseAppAuthCallback(location.href);
const status = document.getElementById("callback-status");
localize(status, "textContent", result.error ? "目录授权未完成。" : "目录授权已完成。");
if (window.opener && !window.opener.closed) {
  window.opener.postMessage({ type: "rpg-directory-authorized", result }, location.origin);
}
document.getElementById("close").onclick = () => window.close();
