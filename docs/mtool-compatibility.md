# MTool 文件兼容性验证

支持 RPG Maker MV 和 MZ 的 MTool 词表及存档文件。 [导入与导出方法](mtool.md)

## 翻译词表

回归样本覆盖 JSON 词表、`lastLoadedTrsFile` 记录、原文件元数据和手动修订。浏览器测试检查游戏库格式及 `ManualTransFile.json` 的三种导出方式。修正后的词表保留游戏控制码和名词修订。

游戏目录自带的 `MToolTranslator` 识别与优先级设置使用模拟插件验证。

## 存档备份

MV 和 MZ 的回归覆盖备份 ZIP 读取、目录权限、从备份中选择槽位恢复及再导出。含 `Contents.json` 的备份映射到 MV 的存档 1 或 MZ 的自动存档。

游玩快照与定时备份使用游戏库自己的设置。可在备份列表查看快照时间、地图和游玩时长。
