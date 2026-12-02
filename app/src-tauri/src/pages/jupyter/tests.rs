use serde_json::json;

use super::{is_jupyter, markdown};

/// One cell of every kind and an output of every type.
fn notebook() -> serde_json::Value {
    json!({
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": { "name": "python3", "language": "python", "display_name": "Python 3" },
            "language_info": { "name": "python" }
        },
        "cells": [
            { "cell_type": "markdown", "metadata": {}, "source": ["# Week 3\n", "\n", "Some $x^2$ maths."] },
            {
                "cell_type": "code", "execution_count": 1, "metadata": {},
                "source": "import pandas as pd\nprint('loaded')",
                "outputs": [
                    { "output_type": "stream", "name": "stdout", "text": ["loaded\n"] }
                ]
            },
            {
                "cell_type": "code", "execution_count": 2, "metadata": {},
                "source": ["df.head()"],
                "outputs": [
                    {
                        "output_type": "execute_result", "execution_count": 2, "metadata": {},
                        "data": {
                            "text/html": "<table><tr><td>1</td></tr></table>",
                            "text/plain": ["   a\n", "0  1"]
                        }
                    },
                    {
                        "output_type": "display_data", "metadata": {},
                        "data": { "text/html": "<div>only html</div>" }
                    }
                ]
            },
            {
                "cell_type": "code", "execution_count": 3, "metadata": {},
                "source": "plt.plot(xs)",
                "outputs": [
                    {
                        "output_type": "display_data", "metadata": {},
                        "data": { "image/png": "iVBORw0KGgo=", "text/plain": "<Figure size 640x480 with 1 Axes>" }
                    }
                ]
            },
            {
                "cell_type": "code", "execution_count": 4, "metadata": {},
                "source": "1/0",
                "outputs": [
                    {
                        "output_type": "error", "ename": "ZeroDivisionError", "evalue": "division by zero",
                        "traceback": [
                            "\u{1b}[0;31m---------------------------------------------------------------------------\u{1b}[0m",
                            "\u{1b}[0;31mZeroDivisionError\u{1b}[0m: division by zero"
                        ]
                    }
                ]
            },
            { "cell_type": "code", "execution_count": null, "metadata": {}, "source": "s = '```'", "outputs": [] },
            { "cell_type": "raw", "metadata": {}, "source": "raw text" }
        ]
    })
}

#[test]
fn a_notebook_reads_as_markdown_with_its_text_outputs() {
    let bytes = serde_json::to_vec(&notebook()).unwrap();
    let expected = "\
# Week 3

Some $x^2$ maths.

In [1]:

```python
import pandas as pd
print('loaded')
```

```
loaded
```

In [2]:

```python
df.head()
```

Out [2]:

```
   a
0  1
```

In [3]:

```python
plt.plot(xs)
```

[figure: image/png]

In [4]:

```python
1/0
```

```
---------------------------------------------------------------------------
ZeroDivisionError: division by zero
```

In [ ]:

````python
s = '```'
````

```
raw text
```
";
    assert_eq!(markdown("week3.ipynb", &bytes).unwrap(), expected);
}

#[test]
fn an_older_or_broken_notebook_is_refused_plainly() {
    let v3 = serde_json::to_vec(&json!({ "nbformat": 3, "worksheets": [] })).unwrap();
    assert_eq!(
        markdown("old.ipynb", &v3),
        Err("old.ipynb is a version 3 notebook; open it in Jupyter to upgrade it.".into())
    );
    for broken in [&b"not json"[..], b"{}", b"{\"nbformat\": 4}"] {
        assert_eq!(
            markdown("x.ipynb", broken),
            Err("x.ipynb isn't a Jupyter notebook Oculus can read.".into())
        );
    }
}

#[test]
fn notebooks_are_known_by_name() {
    assert!(is_jupyter("courses/X/Labs/Week 3.IPYNB"));
    assert!(!is_jupyter("courses/X/Notes/week.notebook"));
}
