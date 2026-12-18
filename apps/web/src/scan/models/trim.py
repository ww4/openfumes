# Made read-text.onnx and characters.json from the PP-OCRv6 tiny originals. See README.md.
# Keep only the characters a price, a fuel name, a receipt or a station name in the US can hold.
import json, sys
import numpy as np, onnx
from onnx import numpy_helper
src, chars_src, dst, chars_dst = sys.argv[1:5]
chars = json.load(open(chars_src))
keep_chars = [c for c in chars if 32 <= ord(c) < 127 or c in '·–—’¢°' or ('À' <= c <= 'ÿ' and c not in '×÷')]
# class 0 is "nothing", then the characters, then a space
classes = [0] + [chars.index(c) + 1 for c in keep_chars] + [len(chars) + 1]
m = onnx.load(src)
init = {i.name: i for i in m.graph.initializer}
for name, axis in (('linear_1.w_0', 1), ('linear_1.b_0', 0)):
    a = numpy_helper.to_array(init[name])
    new = numpy_helper.from_array(np.ascontiguousarray(np.take(a, classes, axis=axis)), name)
    init[name].CopyFrom(new)
# The declared shapes of the output and anything after the last layer still say the old number of classes.
for value in [*m.graph.output, *m.graph.value_info]:
    for dim in value.type.tensor_type.shape.dim:
        if dim.HasField('dim_value') and dim.dim_value == len(chars) + 2:
            dim.dim_value = len(classes)
onnx.checker.check_model(m)
onnx.shape_inference.infer_shapes(m, strict_mode=True)
onnx.save(m, dst)
json.dump(''.join(keep_chars), open(chars_dst, 'w'), ensure_ascii=False)
print(len(classes), 'classes,', len(keep_chars), 'characters')
