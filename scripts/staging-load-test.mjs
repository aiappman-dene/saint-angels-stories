import http from "node:http";
import assert from "node:assert/strict";

const rps = Math.min(100, Math.max(50, Number(process.env.LOAD_RPS || 50)));
const seconds = Math.min(30, Math.max(5, Number(process.env.LOAD_SECONDS || 5)));
const vertexLatencyMs = 150;
const maxConcurrent = 100;
let active = 0;
let accepted = 0;
let completed = 0;
let rejected = 0;
let maxObserved = 0;

const mock = http.createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/mock-story") return res.writeHead(404).end();
  if (active >= maxConcurrent) {
    rejected += 1;
    return res.writeHead(429).end("queue_backpressure");
  }
  active += 1;
  accepted += 1;
  maxObserved = Math.max(maxObserved, active);
  setTimeout(() => {
    active -= 1;
    completed += 1;
    res.writeHead(202, { "content-type": "application/json" });
    res.end(JSON.stringify({ state: "queued", vertex: "mocked" }));
  }, vertexLatencyMs);
});

await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
const { port } = mock.address();
const start = Date.now();
const total = rps * seconds;
const requests = [];
for (let i = 0; i < total; i += 1) {
  const target = start + Math.floor((i / rps) * 1000);
  const delay = Math.max(0, target - Date.now());
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  requests.push(fetch(`http://127.0.0.1:${port}/mock-story`, { method: "POST", body: "{}" }).then((response) => response.status));
}
const statuses = await Promise.all(requests);
while (active > 0) await new Promise((resolve) => setTimeout(resolve, 10));
mock.close();

assert.equal(statuses.length, total);
assert.equal(completed + rejected, total);
assert.ok(maxObserved <= maxConcurrent);
console.log(JSON.stringify({
  ok: true,
  mode: "staging-mocked-vertex",
  rps,
  seconds,
  total,
  vertexLatencyMs,
  accepted,
  completed,
  rejected,
  maxObservedConcurrency: maxObserved,
  note: "No Vertex AI or production endpoint was called.",
}, null, 2));
