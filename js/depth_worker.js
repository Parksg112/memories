// ============================================================================
// ARCHIVAL V3 — On-Device Depth Anything V2 Small Web Worker
// Runs 100% locally in WebAssembly (your photos never leave your device).
// ============================================================================
"use strict";

var ORT_CDN = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.17.3/dist/";
var MODEL_URL = "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_quantized.onnx";
var session = null;

async function fetchModelBytes(url) {
  var resp = await fetch(url);
  if (!resp.ok) throw new Error("HTTP " + resp.status);
  var buf = await resp.arrayBuffer();
  return new Uint8Array(buf);
}

async function initModel() {
  importScripts(ORT_CDN + "ort.wasm.min.js");
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = ORT_CDN;
  ort.env.logLevel = "error";
  var modelBytes = await fetchModelBytes(MODEL_URL);
  session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
    logSeverityLevel: 3
  });
}

async function runDepth(msg) {
  var w = msg.w, h = msg.h;
  var rgba = new Uint8ClampedArray(msg.rgba);
  var n = w * h;
  var input = new Float32Array(3 * n);
  for (var i = 0; i < n; i++) {
    input[i] = (rgba[4 * i] / 255 - 0.485) / 0.229;
    input[n + i] = (rgba[4 * i + 1] / 255 - 0.456) / 0.224;
    input[2 * n + i] = (rgba[4 * i + 2] / 255 - 0.406) / 0.225;
  }
  var t0 = performance.now();
  var feeds = {};
  feeds[session.inputNames[0]] = new ort.Tensor("float32", input, [1, 3, h, w]);
  var outTensor = (await session.run(feeds))[session.outputNames[0]];
  var data = outTensor.data;
  var dims = outTensor.dims;
  var oh = dims[dims.length - 2];
  var ow = dims[dims.length - 1];
  var near = new Float32Array(ow * oh);
  for (var j = 0; j < near.length; j++) near[j] = data[j];
  postMessage(
    { type: "depth", id: msg.id, w: ow, h: oh, near: near, ms: performance.now() - t0 },
    [near.buffer]
  );
}

var queue = Promise.resolve();
onmessage = function (ev) {
  queue = queue.then(async function () {
    var d = ev.data;
    if (d.type === "init") {
      try {
        await initModel();
        postMessage({
          type: "ready",
          spec: { kind: "depth-anything", long: d.isMobile ? 280 : 448, multiple: 14 }
        });
      } catch (err) {
        postMessage({ type: "fail", error: String((err && err.message) || err) });
      }
    } else if (d.type === "run") {
      try {
        if (!session) throw new Error("no model");
        await runDepth(d);
      } catch (err) {
        postMessage({ type: "runfail", id: d.id, error: String((err && err.message) || err) });
      }
    }
  });
};
