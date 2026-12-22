# ParseDock 评测说明

本文件用于说明评测脚本的基本用法。评测前需要准备样本清单与人工标注。

## 一、准备数据

- 样本清单：`evaluation/cases/cases.json`
- 人工标注：`evaluation/annotations/<case_code>.json`
- 运行结果：`evaluation/results/<case_code>.json`

### 1.1 字段约定

人工标注中 `expected_blocks` 按阅读顺序排列。

## 二、运行命令

```python
from evaluation.scripts import evaluate

def run():
    return "demo"
```

## 三、注意事项

评测结果以 PASS、FAIL、ERROR 三种判定统计。
