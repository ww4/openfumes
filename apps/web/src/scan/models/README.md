PP-OCRv6 tiny from [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), by the PaddlePaddle authors, under the Apache License 2.0 (see `LICENSE`). The files are unchanged apart from their names, except that `read-text.onnx` and `characters.json` keep only the 162
characters that US prices, fuel names, receipts and station names use (Latin letters, digits, punctuation), out of
6,904. `trim.py` made them from the originals: `python3 trim.py <original .onnx> <original characters.json>
read-text.onnx characters.json` (needs the `onnx` and `numpy` packages). That halves the download and keeps the reader
from answering in characters no sign here uses.

| File | From | SHA-256 |
| --- | --- | --- |
| `find-text.onnx` | [PP-OCRv6_tiny_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx) | `193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8` |
| `read-text.onnx` | [PP-OCRv6_tiny_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx), trimmed | original `9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6`, trimmed `f5e7795ca35edd016a6a81676b76654456f61e506fc9396fd74f3ba4797d3c99` |
| `characters.json` | `character_dict` in `inference.yml` of the second, trimmed | |
