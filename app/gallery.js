// Run inside the game iframe and only patch recognized recollection UI methods.
export function createGalleryControls(engine, t = key => key) {
  const wrapped = new WeakSet();
  const recollectionLists = new WeakSet();
  let enabled = false;

  function standardList() {
    const list = engine.Window_RecList;
    return typeof list?.prototype?.is_valid_picture === "function" ? list : null;
  }

  function extendedScene() {
    const scene = engine.Scene_Recollection;
    return typeof scene?.prototype?.createEventWindow === "function" ? scene : null;
  }

  function patch(object, key, wrap) {
    const previous = object?.[key];
    if (typeof previous !== "function" || wrapped.has(previous)) return;
    const replacement = wrap(previous);
    object[key] = replacement;
    wrapped.add(replacement);
  }

  function registerList(list) {
    if (typeof list?.isEnabled !== "function" || typeof list.loadBitmaps !== "function") return;
    patch(list, "isEnabled", previous => function (...args) {
      return enabled || previous.apply(this, args);
    });
    recollectionLists.add(list);
  }

  function updateVisibleList() {
    const scene = engine.SceneManager?._scene;
    if (!scene) return;
    const galleryScene = extendedScene();
    if (galleryScene && scene instanceof galleryScene) {
      registerList(scene._listWindow);
      if (recollectionLists.has(scene._listWindow)) {
        if (enabled) scene._listWindow.loadBitmaps();
        scene._listWindow.refresh?.();
      }
    }
    const galleryWindow = standardList();
    if (galleryWindow && Array.isArray(scene._windowLayer?.children)) {
      for (const child of scene._windowLayer.children) {
        if (child instanceof galleryWindow) child.refresh?.();
      }
    }
  }

  function status() {
    return { supported: Boolean(standardList() || extendedScene()), enabled };
  }

  return {
    status,
    set(value) {
      if (typeof value !== "boolean" || !status().supported) throw new Error(t("当前游戏没有识别到支持的回想插件"));
      if (enabled === value) return status();
      enabled = value;
      patch(standardList()?.prototype, "is_valid_picture", previous => function (index) {
        return (enabled && Number.isInteger(index) && index >= 0) || previous.apply(this, arguments);
      });
      patch(extendedScene()?.prototype, "createEventWindow", previous => function (...args) {
        const result = previous.apply(this, args);
        registerList(this._listWindow);
        if (enabled && recollectionLists.has(this._listWindow)) this._listWindow.loadBitmaps();
        return result;
      });
      updateVisibleList();
      return status();
    }
  };
}
