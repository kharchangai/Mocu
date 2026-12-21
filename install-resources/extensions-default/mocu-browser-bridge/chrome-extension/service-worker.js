import { runAction } from "./browser-actions.js";
const BRIDGE_URL = "ws://127.0.0.1:38742";
const HEARTBEAT_ALARM = "mocu-browser-bridge-heartbeat";
let socket = null;
let reconnectTimer = null;
let connecting = false;

async function publishStatus(status, message = "") {
  await chrome.storage.local.set({ bridgeStatus: status, bridgeMessage: message });
  try { await chrome.runtime.sendMessage({ type: "bridgeStatus", status, message }); } catch {}
}
function scheduleReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => { void connect(); }, 2_000);
}
async function connect() {
  if (connecting || (socket && [WebSocket.OPEN, WebSocket.CONNECTING].includes(socket.readyState))) return;
  connecting = true;
  try {
    const ws = new WebSocket(BRIDGE_URL); socket = ws;
    ws.addEventListener("open", () => { connecting = false; });
    ws.addEventListener("message", (event) => { void handleServerMessage(ws, event.data); });
    ws.addEventListener("close", (event) => { connecting = false; if (socket === ws) socket = null; void publishStatus("disconnected", event.reason || "Waiting for the Mocu Browser Bridge App."); scheduleReconnect(); });
    ws.addEventListener("error", () => { connecting = false; void publishStatus("disconnected", "Could not connect. Start the Mocu Browser Bridge App in Mocu."); });
  } catch (error) { connecting = false; await publishStatus("error", String(error?.message || error)); scheduleReconnect(); }
}
async function handleServerMessage(ws, raw) {
  let message; try { message = JSON.parse(raw); } catch { return; }
  if (message.type === "connected") {
    await chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 0.5 });
    await publishStatus("connected", "Chrome is connected to Mocu and ready for browser tasks."); return;
  }
  if (message.type === "heartbeat_ack") return;
  if (message.type === "browser_action") {
    try { const result = await runAction(message.action || {}); ws.send(JSON.stringify({ type: "browser_action_result", requestId: message.requestId, ok: true, result })); }
    catch (error) { ws.send(JSON.stringify({ type: "browser_action_result", requestId: message.requestId, ok: false, error: String(error?.message || error) })); }
  }
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEARTBEAT_ALARM && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "heartbeat" }));
  else if (alarm.name === HEARTBEAT_ALARM) void connect();
});
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "getBridgeStatus") { void chrome.storage.local.get(["bridgeStatus", "bridgeMessage"]).then(sendResponse); return true; }
  if (message?.type === "reconnect") { if (socket) { socket.close(); socket = null; } void connect().then(() => sendResponse({ ok: true })).catch((error) => sendResponse({ ok: false, error: String(error?.message || error) })); return true; }
  return false;
});
chrome.runtime.onStartup.addListener(() => { void connect(); });
chrome.runtime.onInstalled.addListener(() => { void connect(); });
chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 0.5 });
void connect();