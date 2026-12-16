/* NGwave sound handshake test.
 * 1. Sender chirps a tiny "connection note" (~90 bytes) with ggwave.
 * 2. Receiver checks the sender is on the same network; if not it shows an error and stays silent.
 * 3. Receiver chirps its own note back.
 * 4. Both connect directly over Wi-Fi/hotspot with WebRTC (no internet, no servers).
 */
'use strict';

const $ = (id) => document.getElementById(id);
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const QS = new URLSearchParams(location.search);
const MOCK = isLocal && QS.has('mock');                 // automated tests only: "sound" goes over a BroadcastChannel
const FAKE_NET = isLocal ? QS.get('fakenet') : null;    // automated tests only: pretend to be on another network

const MAGIC = 0x4E, VER = 1, T_INVITE = 1, T_REPLY = 2, MAX_NOTE = 140;
const SETUPS = ['actpass', 'active', 'passive'];
const DEVS = ['android', 'iphone', 'tablet', 'windows', 'mac', 'linux'];
const DEV_EMOJI = { android: '📱', iphone: '📱', tablet: '📱', windows: '💻', mac: '💻', linux: '💻' };
const CONNECT_TIMEOUT = 20000;

/* ---------------- small helpers ---------------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logLines = [];
function log(msg) {
  const line = new Date().toTimeString().slice(0, 8) + '  ' + msg;
  logLines.push(line); console.log('[hs]', msg);
  $('log').textContent = logLines.slice(-300).join('\n');
}
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB']; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return n.toFixed(n < 10 ? 1 : 0) + ' ' + u[i];
}
function devType() {
  const u = navigator.userAgent;
  if (/iPhone|iPod/i.test(u)) return 'iphone';
  if (/iPad/i.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return 'tablet';
  if (/Android/i.test(u)) return /Mobile/i.test(u) ? 'android' : 'tablet';
  if (/Windows/i.test(u)) return 'windows';
  if (/Mac/i.test(u)) return 'mac';
  return 'linux';
}
const ADJ = ['Sky', 'Ocean', 'Sunny', 'Cloud', 'Breezy', 'Misty', 'Azure', 'Coral', 'Swift', 'Happy', 'Lucky', 'Pixel'];
const ANIMAL = ['Falcon', 'Dolphin', 'Panda', 'Otter', 'Koala', 'Fox', 'Owl', 'Tiger', 'Penguin', 'Parrot', 'Whale', 'Lynx'];
function myName() {
  try {
    let n = localStorage.getItem('ngwave.name');
    if (!n) { n = ADJ[(Math.random() * ADJ.length) | 0] + ' ' + ANIMAL[(Math.random() * ANIMAL.length) | 0]; localStorage.setItem('ngwave.name', n); }
    return n;
  } catch { return 'My device'; }
}
const me = { name: myName(), dev: devType() };
$('myName').textContent = me.name;

/* ---------------- sound (ggwave) ---------------- */
let gg = null, inst = null, ctx = null, mic = null, micSrc = null, proc = null, analyser = null, onSound = null, levelRaf = 0;
const ggReady = window.ggwave_factory ? ggwave_factory().then((m) => { gg = m; gg.disableLog(); }) : Promise.resolve();
let mockBus = null;

async function audioSetup() {
  if (MOCK) return;
  await ggReady;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ sampleRate: 48000 });
    const p = gg.getDefaultParameters();
    p.sampleRateInp = ctx.sampleRate; p.sampleRateOut = ctx.sampleRate;
    inst = gg.init(p);
    log('Audio ready at ' + ctx.sampleRate + ' Hz');
  }
  if (ctx.state === 'suspended') await ctx.resume();
}
const toI8 = (f32) => { const b = new ArrayBuffer(f32.byteLength); new Float32Array(b).set(f32); return new Int8Array(b); };

// Start the microphone. This also lets the browser reveal this device's real local network address.
async function startMic(handler) {
  onSound = handler;
  if (mic) return;
  mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, autoGainControl: false, noiseSuppression: false } });
  if (MOCK) {
    mockBus = new BroadcastChannel('ngwave-mock-sound');
    mockBus.onmessage = (e) => onSound && onSound(new Uint8Array(e.data));
    return;
  }
  micSrc = ctx.createMediaStreamSource(mic);
  analyser = ctx.createAnalyser(); analyser.fftSize = 512;
  proc = ctx.createScriptProcessor(1024, 1, 1);
  proc.onaudioprocess = (e) => {
    const r = gg.decode(inst, toI8(e.inputBuffer.getChannelData(0)));
    if (r && r.length && onSound) onSound(new Uint8Array(r));
  };
  micSrc.connect(analyser); micSrc.connect(proc); proc.connect(ctx.destination);
  const buf = new Uint8Array(analyser.fftSize);
  const tick = () => {
    analyser.getByteTimeDomainData(buf);
    let s = 0; for (const v of buf) s += (v - 128) * (v - 128);
    $('level').style.setProperty('--lv', Math.min(1, Math.sqrt(s / buf.length) / 40).toFixed(3));
    levelRaf = requestAnimationFrame(tick);
  };
  tick();
  log('Microphone on');
}
function stopMic() {
  cancelAnimationFrame(levelRaf);
  try { proc && proc.disconnect(); micSrc && micSrc.disconnect(); } catch { /* ignore */ }
  if (mic) mic.getTracks().forEach((t) => t.stop());
  if (mockBus) mockBus.close();
  mic = micSrc = proc = analyser = mockBus = null;
  $('level').style.setProperty('--lv', 0);
}
let chirping = false;
async function chirp(bytes) {
  chirping = true; $('stage').classList.add('chirp');
  try {
    if (MOCK) { await sleep(800); mockBus && mockBus.postMessage(bytes.buffer.slice(0)); await sleep(200); return; }
    const proto = gg.ProtocolId['GGWAVE_PROTOCOL_' + $('proto').value];
    const wf = gg.encode(inst, bytes, proto, +$('vol').value);
    const f32 = new Float32Array(wf.buffer.slice(wf.byteOffset, wf.byteOffset + wf.byteLength));
    const buf = ctx.createBuffer(1, f32.length, ctx.sampleRate);
    buf.getChannelData(0).set(f32);
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    log(`Chirping ${bytes.length} bytes (${buf.duration.toFixed(1)} s, ${$('proto').value.toLowerCase()})`);
    await new Promise((res) => { src.onended = res; src.start(); });
  } finally {
    chirping = false; $('stage').classList.remove('chirp');
  }
}

/* ---------------- network addresses ---------------- */
// host candidates from an SDP: IPv4 addresses or hidden ".local" names
function hostCands(sdp) {
  const out = [];
  for (const line of sdp.split(/\r?\n/)) {
    const m = line.match(/^a=candidate:\S+ \d+ (udp|UDP) \d+ (\S+) (\d+) typ host/);
    if (!m) continue;
    const addr = m[2], port = +m[3];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(addr) && !addr.startsWith('127.') && !addr.startsWith('169.254.')) out.push({ kind: 4, addr, port });
    else if (/^[0-9a-f-]{36}\.local$/i.test(addr)) out.push({ kind: 6, addr, port });
  }
  const seen = new Set();
  return out.filter((c) => (seen.has(c.addr) ? false : seen.add(c.addr))).sort((a, b) => a.kind - b.kind);
}
function waitGather(pc, ms = 3000) {
  return new Promise((res) => {
    if (pc.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, ms);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
}
async function myAddresses() {
  if (FAKE_NET) return [FAKE_NET + '.77'];
  const pc = new RTCPeerConnection({ iceServers: [] });
  pc.createDataChannel('probe');
  await pc.setLocalDescription(await pc.createOffer());
  await waitGather(pc, 2000);
  const ips = hostCands(pc.localDescription.sdp).filter((c) => c.kind === 4).map((c) => c.addr);
  pc.close();
  return ips;
}
const net24 = (ip) => ip.split('.').slice(0, 3).join('.');
const netLabel = (ips) => (ips.length ? ips.map((ip) => net24(ip) + '.x').join(', ') : 'not visible');
// 'yes' | 'no' | 'unknown'
function sameNetwork(mine, theirs) {
  if (!mine.length || !theirs.length) return 'unknown';
  return mine.some((a) => theirs.some((b) => net24(a) === net24(b))) ? 'yes' : 'no';
}

/* ---------------- the connection note (fits in one ~4 s chirp) ----------------
 * [0]=0x4E [1]=version<<4|type [2,3]=session [4]=setup<<4|device
 * name(len+bytes) ufrag(len+bytes) pwd(len+bytes) fingerprint(32) count, then per address:
 * kind(4=IPv4 +4 bytes, 6=hidden .local name +16 bytes) + port(2)
 */
function encodeNote(type, sid, sdp, name) {
  const ufrag = (sdp.match(/a=ice-ufrag:(\S+)/) || [])[1];
  const pwd = (sdp.match(/a=ice-pwd:(\S+)/) || [])[1];
  const fpm = sdp.match(/a=fingerprint:sha-256 ([0-9A-Fa-f:]+)/);
  const setup = SETUPS.indexOf((sdp.match(/a=setup:(\w+)/) || [])[1]);
  if (!ufrag || !pwd || !fpm || setup < 0) throw new Error('This browser produced an unexpected connection format');
  const fp = fpm[1].split(':').map((h) => parseInt(h, 16));
  let cands = hostCands(sdp).slice(0, 4);
  const enc = new TextEncoder();
  const build = (nm, cs) => {
    const b = [MAGIC, (VER << 4) | type, sid >> 8, sid & 255, (setup << 4) | Math.max(0, DEVS.indexOf(me.dev))];
    const nb = enc.encode(nm).slice(0, 20); b.push(nb.length, ...nb);
    const ub = enc.encode(ufrag); b.push(ub.length, ...ub);
    const pb = enc.encode(pwd); b.push(pb.length, ...pb);
    b.push(...fp, cs.length);
    for (const c of cs) {
      b.push(c.kind);
      if (c.kind === 4) b.push(...c.addr.split('.').map(Number));
      else b.push(...c.addr.slice(0, 36).replace(/-/g, '').match(/../g).map((h) => parseInt(h, 16)));
      b.push(c.port >> 8, c.port & 255);
    }
    return Uint8Array.from(b);
  };
  let out = build(name, cands);
  while (out.length > MAX_NOTE && cands.length > 1) { cands = cands.slice(0, -1); out = build(name, cands); }
  if (out.length > MAX_NOTE) out = build('', cands);
  if (out.length > MAX_NOTE) throw new Error('Connection note too large');
  return out;
}
function decodeNote(b) {
  try {
    if (b.length < 45 || b[0] !== MAGIC || (b[1] >> 4) !== VER) return null;
    const dec = new TextDecoder();
    let o = 5;
    const str = () => { const n = b[o++]; const s = dec.decode(b.slice(o, o + n)); o += n; if (o > b.length) throw 0; return s; };
    const n = { type: b[1] & 15, sid: (b[2] << 8) | b[3], setup: SETUPS[b[4] >> 4], dev: DEVS[b[4] & 15] || 'android' };
    n.name = str().replace(/[‪-‮⁦-⁩]/g, '') || 'Other device';
    n.ufrag = str(); n.pwd = str();
    n.fp = Array.from(b.slice(o, o + 32)); o += 32;
    const count = b[o++]; n.cands = [];
    for (let i = 0; i < count; i++) {
      const kind = b[o++];
      let addr;
      if (kind === 4) { addr = Array.from(b.slice(o, o + 4)).join('.'); o += 4; }
      else if (kind === 6) {
        const h = Array.from(b.slice(o, o + 16)).map((x) => x.toString(16).padStart(2, '0')).join(''); o += 16;
        addr = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`;
      } else return null;
      const port = (b[o] << 8) | b[o + 1]; o += 2;
      n.cands.push({ kind, addr, port });
    }
    if (o > b.length || !n.setup || n.fp.length !== 32 || !/^[\x21-\x7e]{4,256}$/.test(n.ufrag + n.pwd)) return null;
    return n;
  } catch { return null; }
}
// Rebuild a full WebRTC description from the note
function buildSdp(n) {
  const fp = n.fp.map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(':');
  const L = ['v=0', `o=- ${Date.now()} 2 IN IP4 127.0.0.1`, 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${n.ufrag}`, `a=ice-pwd:${n.pwd}`, 'a=ice-options:trickle', `a=fingerprint:sha-256 ${fp}`,
    `a=setup:${n.setup}`, 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144'];
  n.cands.forEach((c, i) => L.push(`a=candidate:${i + 1} 1 udp ${2122260223 - i} ${c.addr} ${c.port} typ host generation 0`));
  L.push('a=end-of-candidates');
  return L.join('\r\n') + '\r\n';
}

/* ---------------- UI state ---------------- */
let role = null, pc = null, dc = null, sid = 0, peer = null, myIps = [], waiter = null, answered = null, connTimer = 0, runId = 0;
const STEPS = {
  send: ['Sending sound invite', 'Waiting for the reply chirp', 'Checking same network', 'Connecting over Wi-Fi'],
  recv: ['Listening for an invite', 'Checking same network', 'Sending sound reply', 'Connecting over Wi-Fi'],
};
function show(card) { for (const c of ['startCard', 'liveCard', 'errCard', 'okCard']) $(c).classList.toggle('hidden', c !== card); }
function setSteps(r) { $('steps').replaceChildren(...STEPS[r].map((t) => Object.assign(document.createElement('li'), { textContent: t }))); }
function step(i, state) { const li = $('steps').children[i]; if (li) li.className = state; }
function live(title, sub) { $('liveTitle').textContent = title; $('liveSub').textContent = sub || ''; }
function showNets(theirs) {
  const parts = [`This device: <b>${netLabel(myIps)}</b>`];
  if (theirs) parts.push(`${escapeHtml(peer ? peer.name : 'Other device')}: <b>${netLabel(theirs)}</b>`);
  $('nets').innerHTML = parts.join('<br>');
}
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fail(title, text, tips) {
  clearTimeout(connTimer);
  log('FAILED: ' + title + ' — ' + text);
  $('errTitle').textContent = title; $('errText').textContent = text;
  $('errTips').replaceChildren(...(tips || []).map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  $('stage').classList.add('fail');
  show('errCard');
  teardown(false);
}
function teardown(stopAll = true) {
  runId++;
  if (waiter) { waiter.res(null); waiter = null; }
  clearTimeout(connTimer);
  if (dc) { dc.onclose = null; try { dc.close(); } catch { /* ignore */ } }
  if (pc) { pc.oniceconnectionstatechange = null; try { pc.close(); } catch { /* ignore */ } }
  pc = dc = null; answered = null;
  stopMic(); keepAwake(false);
  if (stopAll) role = null;
}
const NET_TIPS = [
  'Both devices must be on the same Wi-Fi, or the laptop must be joined to the phone\'s hotspot.',
  'Turn off VPN or company security apps (e.g. Zscaler) — they block local connections.',
  'Some office/hotel/college Wi-Fi blocks devices from talking to each other. Use a phone hotspot instead.',
  'On Android, turn off mobile data and choose "Stay connected" if it says the Wi-Fi has no internet.',
];

let wake = null;
function keepAwake(on) {
  try {
    if (on && !wake && navigator.wakeLock) navigator.wakeLock.request('screen').then((w) => { wake = w; }).catch(() => {});
    if (!on && wake) { wake.release(); wake = null; }
  } catch { /* ignore */ }
}

/* ---------------- SENDER ---------------- */
async function startSend() {
  teardown(); role = 'send'; const my = runId;
  show('liveCard'); setSteps('send'); $('stage').className = 'stage'; $('devIcon').textContent = DEV_EMOJI[me.dev];
  live('Getting ready…', 'Allow the microphone — it listens for the other device\'s reply.');
  try { await audioSetup(); await startMic(onHeard); } catch (e) { return fail('Microphone needed', 'The microphone is used to hear the other device. ' + e.message, ['Allow microphone access for this page and try again.']); }
  keepAwake(true);
  myIps = await myAddresses(); showNets(null);
  log('My addresses: ' + (myIps.join(', ') || 'none visible'));
  if (my !== runId) return;
  pc = newPc();
  setupChannel(pc.createDataChannel('ngwave', { ordered: true }));
  await pc.setLocalDescription(await pc.createOffer());
  await waitGather(pc);
  sid = (Math.random() * 65536) | 0;
  const note = encodeNote(T_INVITE, sid, pc.localDescription.sdp, me.name);
  log(`Invite note: ${note.length} bytes, addresses: ${hostCands(pc.localDescription.sdp).map((c) => c.addr).join(', ') || 'none'}`);
  for (let attempt = 1; attempt <= 3 && my === runId; attempt++) {
    step(0, 'active'); live(attempt === 1 ? 'Chirping…' : `Chirping again (try ${attempt} of 3)…`, 'Hold the devices close. The other device must be on Receive.');
    await chirp(note);
    if (my !== runId) return;
    step(0, 'done'); step(1, 'active'); live('Listening for the reply…', 'The other device answers with its own chirp.');
    const reply = await new Promise((res) => { waiter = { res }; setTimeout(() => res(null), 11000); });
    waiter = null;
    if (my !== runId) return;
    if (reply) return gotReply(reply);
    log('No reply heard (attempt ' + attempt + ')');
  }
  if (my === runId) {
    step(1, 'fail');
    fail('No device answered', 'Nothing replied to the chirp.', [
      'On the other device, open this page and tap Receive first.',
      'Turn the volume up on both, keep them within 1 metre, and remove Bluetooth earphones.',
      'Try "Fast" in Sound settings.',
      'If the other device showed "Not on the same network", connect both to the same Wi-Fi/hotspot.',
    ]);
  }
}
async function gotReply(n) {
  peer = { name: n.name, dev: n.dev };
  step(1, 'done'); step(2, 'active');
  const theirs = n.cands.filter((c) => c.kind === 4).map((c) => c.addr);
  showNets(theirs);
  const same = sameNetwork(myIps, theirs);
  log(`Reply from ${n.name}: addresses ${n.cands.map((c) => c.addr).join(', ') || 'none'} → same network: ${same}`);
  if (same === 'no') { step(2, 'fail'); return fail('Not on the same network', `${n.name} is on ${netLabel(theirs)}, this device is on ${netLabel(myIps)}.`, NET_TIPS); }
  step(2, 'done'); step(3, 'active'); live('Connecting over Wi-Fi…', `Found ${n.name}`);
  await pc.setRemoteDescription({ type: 'answer', sdp: buildSdp(n) });
  armConnectTimeout();
}

/* ---------------- RECEIVER ---------------- */
async function startRecv() {
  teardown(); role = 'recv'; const my = runId;
  show('liveCard'); setSteps('recv'); $('stage').className = 'stage'; $('devIcon').textContent = DEV_EMOJI[me.dev];
  live('Getting ready…', 'Allow the microphone so this device can hear the sender.');
  try { await audioSetup(); await startMic(onHeard); } catch (e) { return fail('Microphone needed', 'The microphone is used to hear the other device. ' + e.message, ['Allow microphone access for this page and try again.']); }
  keepAwake(true);
  myIps = await myAddresses(); showNets(null);
  log('My addresses: ' + (myIps.join(', ') || 'none visible'));
  if (my !== runId) return;
  step(0, 'active'); live('Listening…', 'Now tap Send on the other device.');
}
async function onInvite(n) {
  if (answered) {
    if (answered.sid === n.sid && answered.note && !chirping) { log('Invite heard again — repeating reply'); await chirp(answered.note); }
    return;
  }
  const my = runId;
  peer = { name: n.name, dev: n.dev };
  step(0, 'done'); step(1, 'active');
  const theirs = n.cands.filter((c) => c.kind === 4).map((c) => c.addr);
  showNets(theirs);
  const same = sameNetwork(myIps, theirs);
  log(`Invite from ${n.name}: addresses ${n.cands.map((c) => c.addr).join(', ') || 'none'} → same network: ${same}`);
  if (same === 'no') {
    // stay silent: a device on another network must not answer
    step(1, 'fail');
    return fail('Not on the same network', `${n.name} wants to connect, but it is on ${netLabel(theirs)} and this device is on ${netLabel(myIps)}. This device did not answer.`, NET_TIPS);
  }
  answered = { sid: n.sid, note: null };
  step(1, 'done'); step(2, 'active'); live('Answering…', `Invite from ${n.name}`);
  pc = newPc();
  pc.ondatachannel = (e) => setupChannel(e.channel);
  await pc.setRemoteDescription({ type: 'offer', sdp: buildSdp(n) });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitGather(pc);
  if (my !== runId) return;
  answered.note = encodeNote(T_REPLY, n.sid, pc.localDescription.sdp, me.name);
  log(`Reply note: ${answered.note.length} bytes`);
  await sleep(300);
  await chirp(answered.note);
  if (my !== runId) return;
  step(2, 'done'); step(3, 'active'); live('Connecting over Wi-Fi…', `Waiting for ${n.name}`);
  armConnectTimeout();
}

/* ---------------- shared ---------------- */
function onHeard(bytes) {
  const n = decodeNote(bytes);
  if (!n) { log(`Heard ${bytes.length} bytes that are not a handshake (ignored)`); return; }
  if (role === 'send' && n.type === T_REPLY && n.sid === sid && waiter) waiter.res(n);
  else if (role === 'recv' && n.type === T_INVITE) onInvite(n).catch((e) => fail('Something went wrong', e.message, NET_TIPS));
}
function newPc() {
  const p = new RTCPeerConnection({ iceServers: [] });      // local network only: no STUN, no TURN
  p.oniceconnectionstatechange = () => {
    log('Wi-Fi link: ' + p.iceConnectionState);
    if (p.iceConnectionState === 'failed') {
      step(3, 'fail');
      fail('Could not connect over Wi-Fi', 'The chirps worked, but the devices could not reach each other on the network.', NET_TIPS);
    }
  };
  return p;
}
function armConnectTimeout() {
  clearTimeout(connTimer);
  connTimer = setTimeout(() => {
    if (!dc || dc.readyState !== 'open') { step(3, 'fail'); fail('Could not connect over Wi-Fi', 'The chirps worked, but no network connection was made within 20 seconds.', NET_TIPS); }
  }, CONNECT_TIMEOUT);
}

async function describePath() {
  try {
    const stats = await pc.getStats();
    let pair = null; const cands = {};
    stats.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
      if (s.type === 'local-candidate' || s.type === 'remote-candidate') cands[s.id] = s;
    });
    if (!pair) stats.forEach((s) => { if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected)) pair = s; });
    if (!pair) return '';
    const l = cands[pair.localCandidateId], r = cands[pair.remoteCandidateId];
    const a = (c) => (c ? (c.address || c.ip || '?') : '?');
    const rtt = pair.currentRoundTripTime != null ? ` · ${Math.round(pair.currentRoundTripTime * 1000)} ms` : '';
    return `Direct local link: ${a(l)} ↔ ${a(r)}${rtt}`;
  } catch { return ''; }
}

/* ---------------- data channel + test file ---------------- */
function setupChannel(ch) {
  dc = ch; ch.binaryType = 'arraybuffer'; ch.bufferedAmountLowThreshold = 1 << 20;
  ch.onopen = onConnected;
  ch.onclose = () => { if (dc === ch) { log('Connection closed'); if (role) fail('Disconnected', 'The other device closed the connection.', []); } };
  ch.onmessage = (e) => (typeof e.data === 'string' ? onMsg(JSON.parse(e.data)) : onChunk(e.data));
  if (ch.readyState === 'open') onConnected();
}
let connectedOnce = false;
async function onConnected() {
  if (connectedOnce) return; connectedOnce = true;
  clearTimeout(connTimer);
  stopMic();
  step(3, 'done'); $('stage').classList.add('done');
  log('Connected ✓');
  await sleep(500);
  $('okMe').textContent = DEV_EMOJI[me.dev]; $('okMeName').textContent = me.name;
  $('okPeer').textContent = DEV_EMOJI[peer ? peer.dev : 'android']; $('okPeerName').textContent = peer ? peer.name : 'Other device';
  show('okCard');
  const path = await describePath();
  $('okPath').textContent = path; log(path);
}
let incoming = null;
function onMsg(m) {
  if (m.t === 'f' && typeof m.name === 'string' && Number.isFinite(m.size)) {
    incoming = { name: m.name.slice(0, 200), size: m.size, got: 0, parts: [], t0: performance.now(), ui: fileRow(m.name.slice(0, 200), m.size, 'Receiving…') };
  } else if (m.t === 'e' && incoming) {
    const inc = incoming; incoming = null;
    const blob = new Blob(inc.parts, { type: 'application/octet-stream' });
    const secs = (performance.now() - inc.t0) / 1000;
    const finish = (ok, note) => {
      inc.ui.done(ok, note);
      if (ok) {
        const b = document.createElement('button'); b.className = 'ghost small'; b.textContent = 'Save';
        b.onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = inc.name.replace(/[\\/:*?"<>|]/g, '_'); a.click(); };
        inc.ui.li.appendChild(b);
      }
    };
    if (inc.got !== inc.size) return finish(false, 'Incomplete');
    const speed = `${fmtBytes(inc.size / Math.max(secs, 0.001))}/s`;
    if (m.sha && crypto.subtle && inc.size <= 512 * 1024 * 1024) {
      blob.arrayBuffer().then((b) => crypto.subtle.digest('SHA-256', b)).then((h) => {
        const hex = [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
        finish(hex === m.sha, hex === m.sha ? `Received ✓ verified · ${speed}` : 'Checksum mismatch');
      });
    } else finish(true, `Received ✓ · ${speed}`);
  }
}
function onChunk(buf) {
  if (!incoming) return;
  incoming.parts.push(buf); incoming.got += buf.byteLength;
  incoming.ui.prog(incoming.got / (incoming.size || 1), `Receiving… ${fmtBytes(incoming.got)} of ${fmtBytes(incoming.size)}`);
}
function fileRow(name, size, state) {
  const li = document.createElement('li');
  const fn = Object.assign(document.createElement('div'), { className: 'fn', textContent: name });
  const fm = Object.assign(document.createElement('div'), { className: 'fm', textContent: `${fmtBytes(size)} · ${state}` });
  const bar = document.createElement('div'); bar.className = 'bar'; const fill = document.createElement('i'); bar.appendChild(fill);
  li.append(fn, fm, bar); $('fileList').prepend(li);
  return {
    li,
    prog(f, t) { fill.style.width = Math.round(f * 100) + '%'; fm.textContent = t; },
    done(ok, t) { fill.style.width = '100%'; fm.textContent = t; fm.className = 'fm ' + (ok ? 'good' : 'bad'); },
  };
}
async function sendFile(f) {
  if (!dc || dc.readyState !== 'open') return;
  const ui = fileRow(f.name, f.size, 'Preparing…');
  let sha = null;
  if (crypto.subtle && f.size <= 512 * 1024 * 1024) {
    const h = await crypto.subtle.digest('SHA-256', await f.arrayBuffer());
    sha = [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  dc.send(JSON.stringify({ t: 'f', name: f.name, size: f.size }));
  const chunk = 64 * 1024, t0 = performance.now(); let off = 0, last = 0;
  while (off < f.size) {
    const buf = await f.slice(off, off + 4 * 1024 * 1024).arrayBuffer();
    for (let p = 0; p < buf.byteLength; p += chunk) {
      while (dc && dc.bufferedAmount > 8 * 1024 * 1024) await sleep(20);
      if (!dc || dc.readyState !== 'open') return ui.done(false, 'Connection lost');
      dc.send(buf.slice(p, p + chunk));
    }
    off += buf.byteLength;
    if (performance.now() - last > 150) { last = performance.now(); ui.prog(off / f.size, `Sending… ${fmtBytes(off)} of ${fmtBytes(f.size)} · ${fmtBytes(off / ((last - t0) / 1000))}/s`); }
  }
  dc.send(JSON.stringify({ t: 'e', sha }));
  ui.done(true, `Sent ✓ · ${fmtBytes(f.size / Math.max((performance.now() - t0) / 1000, 0.001))}/s`);
}

/* ---------------- wiring ---------------- */
$('btnSend').onclick = () => { connectedOnce = false; startSend().catch((e) => fail('Something went wrong', e.message, NET_TIPS)); };
$('btnRecv').onclick = () => { connectedOnce = false; startRecv().catch((e) => fail('Something went wrong', e.message, NET_TIPS)); };
$('btnCancel').onclick = () => { teardown(); show('startCard'); };
$('btnRetry').onclick = () => { teardown(); show('startCard'); };
$('btnDisconnect').onclick = () => { teardown(); show('startCard'); };
$('testFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) sendFile(f); };
$('vol').oninput = () => { $('volOut').textContent = $('vol').value; };
$('btnCopyLog').onclick = () => {
  const text = `NGwave handshake log · ${navigator.userAgent}\n` + logLines.join('\n');
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => { $('btnCopyLog').textContent = 'Copied ✓'; }).catch(() => {
    const r = document.createRange(); r.selectNodeContents($('log')); getSelection().removeAllRanges(); getSelection().addRange(r);
  });
};
log(`Ready · ${me.name} · ${me.dev} · ${navigator.userAgent}`);
if (!window.RTCPeerConnection) fail('Browser not supported', 'This browser cannot make direct connections.', ['Use Chrome or Edge on the laptop, and Chrome (Android) or Safari (iPhone).']);

// test hook (automated tests only)
window.__hs = { encodeNote, decodeNote, buildSdp, sameNetwork, get dc() { return dc; } };
