"""Depth maps for the start page's fake-3D backgrounds.

  python depth.py <model.onnx> <src-dir> <out-dir> id [id ...]

For every <src-dir>/<id>.jpg writes <out-dir>/<id>.jpg (1920 px) and <id>-depth.jpg (white = near).
The depth comes from Depth Anything V2 (ONNX) and is prepared so the shader does not smear edges:
  - estimated at ~1000 px instead of 518 px (finer outlines),
  - guided by the photo, so depth edges sit on the real edges (trees against sky),
  - near areas grown by a few pixels, so the stretch at an edge falls on the calm background,
    not on the foreground object.
"""
import sys
import numpy as np, cv2, onnxruntime as ort

OUT_W, OUT_H = 1920, 1080

def depth_of(sess, img):
    h, w = img.shape[:2]
    W = 1022; H = int(round(W * h / w / 14)) * 14
    x = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2RGB), (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    x = (x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
    d = sess.run(None, {'pixel_values': x.transpose(2, 0, 1)[None].astype(np.float32)})[0][0]
    d = cv2.resize(d, (w, h), interpolation=cv2.INTER_CUBIC)
    return ((d - d.min()) / (d.max() - d.min() + 1e-6)).astype(np.float32)

def main():
    model, src, out, ids = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
    sess = ort.InferenceSession(model, providers=['CPUExecutionProvider'])
    for id_ in ids:
        img = cv2.resize(cv2.imread(f'{src}/{id_}.jpg'), (OUT_W, OUT_H), interpolation=cv2.INTER_AREA)
        d = depth_of(sess, img)
        d = cv2.ximgproc.guidedFilter(img, d, 6, 1e-4)                                   # edges on the photo's edges
        d = cv2.dilate(d, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))           # near wins at the boundary
        d = cv2.GaussianBlur(d, (0, 0), 1.5)                                                # no stair steps
        cv2.imwrite(f'{out}/{id_}.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 82, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
        cv2.imwrite(f'{out}/{id_}-depth.jpg', np.clip(d * 255, 0, 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 92])
        print(id_, flush=True)

main()
