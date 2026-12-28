class AudioEngine {
  constructor() {
    this.context = null;
    this.master = null;
    this.analyser = null;
    this.recorderDestination = null;
    this.recorder = null;
    this.recordedChunks = [];
    this.decks = {};
    this.masterElement = null;
    this.cueElement = null;
    this.cueReady = false;
    this.recordStartedAt = 0;
    this.recordTimer = null;
    this.recordingNameProvider = () => "mix-session";
  }

  async start() {
    if (!this.context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      this.context = new AudioContextClass();

      this.masterLow = new BiquadFilterNode(this.context, { type: "lowshelf", frequency: 300, gain: 0 });
      this.masterMid = new BiquadFilterNode(this.context, { type: "peaking", frequency: 1200, Q: 0.7, gain: 0 });
      this.masterHigh = new BiquadFilterNode(this.context, { type: "highshelf", frequency: 4000, gain: 0 });
      this.master = new GainNode(this.context, { gain: 0.9 });
      this.compressor = new DynamicsCompressorNode(this.context, { threshold: -5, knee: 8, ratio: 6, attack: 0.003, release: 0.18 });
      this.analyser = new AnalyserNode(this.context, { fftSize: 512, smoothingTimeConstant: 0.72 });

      this.masterDestination = this.context.createMediaStreamDestination();
      this.cueDestination = this.context.createMediaStreamDestination();
      this.recorderDestination = this.context.createMediaStreamDestination();

      this.cueDeckBus = new GainNode(this.context, { gain: 1 });
      this.cueDeckMix = new GainNode(this.context, { gain: Math.cos(0.35 * Math.PI / 2) });
      this.cueMasterMix = new GainNode(this.context, { gain: Math.sin(0.35 * Math.PI / 2) });
      this.cueOutputGain = new GainNode(this.context, { gain: 0.8 });

      this.masterLow.connect(this.masterMid).connect(this.masterHigh).connect(this.master).connect(this.compressor).connect(this.analyser);
      this.analyser.connect(this.masterDestination);
      this.analyser.connect(this.recorderDestination);
      this.analyser.connect(this.cueMasterMix).connect(this.cueOutputGain);
      this.cueDeckBus.connect(this.cueDeckMix).connect(this.cueOutputGain);
      this.cueOutputGain.connect(this.cueDestination);

      this.masterElement = this.createOutputElement(this.masterDestination.stream, false);
      this.cueElement = this.createOutputElement(this.cueDestination.stream, true);

      this.decks.a = new Deck(this, document.querySelector('[data-deck="a"]'), document.querySelector('[data-channel="a"]'));
      this.decks.b = new Deck(this, document.querySelector('[data-deck="b"]'), document.querySelector('[data-channel="b"]'));
      this.bindMasterControls();
      this.setCrossfader(0);
      this.setCueMix(0.35);
      this.animate();
    }

    if (this.context.state === "suspended") await this.context.resume();
    await Promise.allSettled([this.masterElement.play(), this.cueElement.play()]);
  }

  createOutputElement(stream, muted) {
    const output = new Audio();
    output.srcObject = stream;
    output.autoplay = true;
    output.playsInline = true;
    output.muted = muted;
    return output;
  }

  bindMasterControls() {
    document.querySelectorAll("[data-master]").forEach((input) => {
      const node = this[`master${input.dataset.master[0].toUpperCase()}${input.dataset.master.slice(1)}`];
      input.addEventListener("input", () => { node.gain.value = Number(input.value); });
    });

    const masterVolume = document.querySelector("#masterVolume");
    masterVolume.addEventListener("input", () => { this.master.gain.value = Number(masterVolume.value); });

    const cueVolume = document.querySelector("#cueVolume");
    cueVolume.addEventListener("input", () => { this.cueOutputGain.gain.value = Number(cueVolume.value); });

    const cueMix = document.querySelector("#cueMix");
    cueMix.addEventListener("input", () => this.setCueMix(Number(cueMix.value)));

    const crossfader = document.querySelector("#crossfader");
    crossfader.addEventListener("input", () => this.setCrossfader(Number(crossfader.value)));
    crossfader.addEventListener("dblclick", () => {
      crossfader.value = 0;
      this.setCrossfader(0);
    });

    document.querySelector("#selectMasterOutput").addEventListener("click", () => this.selectOutput("master"));
    document.querySelector("#selectCueOutput").addEventListener("click", () => this.selectOutput("cue"));
    document.querySelector("#recordMix").addEventListener("click", () => this.toggleRecording());
    document.querySelector("#sessionRecord").addEventListener("click", () => this.toggleRecording());
  }

  async selectOutput(kind) {
    const output = kind === "master" ? this.masterElement : this.cueElement;
    const label = document.querySelector(kind === "master" ? "#masterOutputName" : "#cueOutputName");
    const status = document.querySelector("#outputStatus");

    if (!navigator.mediaDevices?.selectAudioOutput || typeof output.setSinkId !== "function") {
      status.textContent = "SEPARATE OUTPUT SELECTION IS NOT SUPPORTED IN THIS BROWSER";
      status.classList.add("warning");
      return;
    }

    try {
      status.textContent = "WAITING FOR OUTPUT SELECTION";
      status.classList.remove("warning");
      const device = await navigator.mediaDevices.selectAudioOutput();
      await output.setSinkId(device.deviceId);
      label.textContent = (device.label || `${kind.toUpperCase()} DEVICE`).toUpperCase();
      if (kind === "cue") {
        output.muted = false;
        this.cueReady = true;
        document.querySelector("#selectCueOutput").classList.add("active");
      } else {
        document.querySelector("#selectMasterOutput").classList.add("active");
      }
      status.textContent = `${kind === "cue" ? "HEADPHONES" : "MASTER"} ROUTED TO ${label.textContent}`;
    } catch (error) {
      if (error?.name === "NotAllowedError" || error?.name === "AbortError") {
        status.textContent = "OUTPUT SELECTION CANCELLED";
      } else {
        status.textContent = "OUTPUT DEVICE COULD NOT BE ACTIVATED";
        console.error(error);
      }
      status.classList.add("warning");
    }
  }

  setCueMix(value) {
    const normalized = clamp(value, 0, 1);
    const angle = normalized * Math.PI / 2;
    const now = this.context.currentTime;
    this.cueDeckMix.gain.setTargetAtTime(Math.cos(angle), now, 0.008);
    this.cueMasterMix.gain.setTargetAtTime(Math.sin(angle), now, 0.008);
  }

  setCrossfader(value) {
    const normalized = clamp(value, -1, 1);
    const angle = (normalized + 1) * Math.PI / 4;
    const now = this.context.currentTime;
    this.decks.a.crossfade.gain.setTargetAtTime(Math.cos(angle), now, 0.008);
    this.decks.b.crossfade.gain.setTargetAtTime(Math.sin(angle), now, 0.008);
    const position = document.querySelector("#crossfaderPosition");
    position.textContent = normalized < -0.04 ? `1 ${Math.round(Math.abs(normalized) * 100)}` : normalized > 0.04 ? `2 ${Math.round(normalized * 100)}` : "CENTER";
  }

  noteCueState(active, deckId) {
    const status = document.querySelector("#outputStatus");
    if (active && !this.cueReady) {
      status.textContent = `DECK ${deckId.toUpperCase()} CUE ARMED — SELECT HEADPHONES`;
      status.classList.add("warning");
    } else if (active) {
      status.textContent = `DECK ${deckId.toUpperCase()} IS LIVE IN HEADPHONES`;
      status.classList.remove("warning");
    } else {
      const activeDecks = Object.values(this.decks).filter((deck) => deck.cueActive);
      status.textContent = activeDecks.length ? `DECK ${activeDecks.map((deck) => deck.id.toUpperCase()).join(" + ")} IS LIVE IN HEADPHONES` : "NO DECK IS CUED";
    }
  }

  toggleRecording() {
    if (this.recorder?.state === "recording") {
      this.recorder.stop();
      this.setRecordingUi("saving");
      return;
    }

    if (typeof MediaRecorder === "undefined") {
      this.setRecordingUi("error", "RECORDING IS NOT SUPPORTED IN THIS BROWSER");
      return;
    }

    const preferred = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]
      .find((type) => MediaRecorder.isTypeSupported(type)) || "";
    this.recordedChunks = [];
    try {
      this.recorder = new MediaRecorder(this.recorderDestination.stream, preferred ? { mimeType: preferred } : undefined);
    } catch (error) {
      this.setRecordingUi("error", "MASTER RECORDER COULD NOT START");
      console.error(error);
      return;
    }
    this.recorder.ondataavailable = (event) => { if (event.data.size) this.recordedChunks.push(event.data); };
    this.recorder.onstop = () => {
      const recordingType = this.recorder.mimeType || preferred || "audio/webm";
      const extension = recordingType.includes("mp4") ? "m4a" : recordingType.includes("ogg") ? "ogg" : "webm";
      const blob = new Blob(this.recordedChunks, { type: recordingType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const stamp = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
      link.href = url;
      const sessionName = safeFileName(this.recordingNameProvider?.() || "mix-session");
      link.download = `funk-psi-on-${sessionName}-${stamp}.${extension}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.setRecordingUi("ready");
    };
    this.recorder.start(1000);
    this.recordStartedAt = Date.now();
    this.setRecordingUi("recording");
    this.recordTimer = window.setInterval(() => this.setRecordingUi("recording"), 1000);
  }

  setRecordingUi(state, message = "") {
    const recording = state === "recording";
    const mixerButton = document.querySelector("#recordMix");
    const sessionButton = document.querySelector("#sessionRecord");
    const elapsed = recording ? formatDuration((Date.now() - this.recordStartedAt) / 1000) : "";

    mixerButton.classList.toggle("recording", recording);
    sessionButton.classList.toggle("recording", recording);
    mixerButton.querySelector("span").textContent = recording ? "STOP + SAVE" : "RECORD MIX";
    sessionButton.querySelector("span").textContent = recording ? "STOP + SAVE SESSION" : "START MIX SESSION";

    if (state !== "recording" && this.recordTimer) {
      window.clearInterval(this.recordTimer);
      this.recordTimer = null;
    }

    const shortStatus = state === "saving" ? "SAVING" : state === "error" ? "ERROR" : recording ? elapsed : "READY";
    const longStatus = message || (state === "saving" ? "ENCODING MASTER MIX" : state === "error" ? "RECORDER ERROR" : recording ? `MASTER RECORDING · ${elapsed}` : "MASTER RECORDER READY");
    document.querySelector("#recordStatus").textContent = shortStatus;
    document.querySelector("#sessionRecordStatus").textContent = longStatus;
  }

  animate() {
    const masterData = new Uint8Array(this.analyser.fftSize);
    const masterBars = [...document.querySelectorAll("#masterMeter i")];
    const frame = () => {
      this.analyser.getByteTimeDomainData(masterData);
      lightMeter(masterBars, rms(masterData));
      Object.values(this.decks).forEach((deck) => deck.renderFrame());
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}

class MusicLibrary {
  constructor(engine) {
    this.engine = engine;
    this.engine.library = this;
    this.selectedTrack = null;
    this.tracks = [];
    this.trackFiles = new Map();
    this.storageKey = "funk-psi-on.playlists.v1";
    this.activeKey = "funk-psi-on.playlists.active";
    this.playlists = this.restorePlaylists();
    this.activePlaylistId = this.restoreActivePlaylist();
    this.trackList = document.querySelector("#libraryTracks");
    this.playlistList = document.querySelector("#playlistTracks");
    this.playlistSelect = document.querySelector("#playlistSelect");
    this.status = document.querySelector("#libraryStatus");
    this.search = document.querySelector("#trackSearch");
    this.fallbackInput = document.querySelector("#musicFolderFallback");

    if (!this.playlists.length) this.createPlaylist("NEW MIX", false);
    if (!this.playlists.some((playlist) => playlist.id === this.activePlaylistId)) this.activePlaylistId = this.playlists[0].id;
    this.bind();
    this.render();
    this.engine.recordingNameProvider = () => this.activePlaylist()?.name || "mix-session";
  }

  bind() {
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        this.selectedTrack = null;
        this.updateSelection();
        this.status.textContent = 'SELECTION CLEARED — SELECT A SONG OR SCRATCH A VINYL';
      }
    });
    document.querySelector("#openMusicFolder").addEventListener("click", () => this.openFolder());
    document.querySelector("#newPlaylist").addEventListener("click", () => this.createPlaylist());
    this.search.addEventListener("input", () => this.renderLibraryTracks());
    this.playlistSelect.addEventListener("change", () => {
      this.activePlaylistId = this.playlistSelect.value;
      this.persist();
      this.renderPlaylistTracks();
    });
    this.fallbackInput.addEventListener("change", () => {
      const files = [...this.fallbackInput.files].map((file) => ({
        file,
        path: file.webkitRelativePath || file.name,
      }));
      const rootName = files[0]?.path.split("/")[0] || "MUSIC FOLDER";
      this.indexFiles(files, rootName);
      this.fallbackInput.value = "";
    });
  }

  restorePlaylists() {
    try {
      const parsed = JSON.parse(localStorage.getItem(this.storageKey) || "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((playlist) => playlist && typeof playlist.name === "string" && Array.isArray(playlist.tracks));
    } catch {
      return [];
    }
  }

  restoreActivePlaylist() {
    try { return localStorage.getItem(this.activeKey) || ""; } catch { return ""; }
  }

  persist() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.playlists));
      localStorage.setItem(this.activeKey, this.activePlaylistId);
    } catch {}
  }

  activePlaylist() {
    return this.playlists.find((playlist) => playlist.id === this.activePlaylistId) || this.playlists[0];
  }

  createPlaylist(suppliedName = null, ask = true) {
    const response = suppliedName || (ask ? window.prompt("PLAYLIST NAME", "NEW MIX") : "NEW MIX");
    const name = response?.trim();
    if (!name) return;
    const playlist = { id: `playlist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, tracks: [] };
    this.playlists.push(playlist);
    this.activePlaylistId = playlist.id;
    this.persist();
    if (this.playlistSelect) this.render();
  }

  async openFolder() {
    this.status.textContent = "CHOOSE A FOLDER AND ALLOW READ ACCESS — ORIGINAL FILES ARE NEVER MODIFIED";
    if (typeof window.showDirectoryPicker !== "function") {
      this.fallbackInput.click();
      return;
    }

    try {
      const root = await window.showDirectoryPicker({ mode: "read" });
      const files = [];
      await this.readDirectory(root, root.name, files);
      this.indexFiles(files, root.name);
    } catch (error) {
      if (error?.name === "AbortError") this.status.textContent = "FOLDER SELECTION CANCELLED";
      else {
        this.status.textContent = "FOLDER ACCESS UNAVAILABLE — REOPEN THE FOLDER AND ALLOW READ ACCESS";
        console.error(error);
      }
    }
  }

  async readDirectory(directory, path, output) {
    for await (const handle of directory.values()) {
      const childPath = `${path}/${handle.name}`;
      if (handle.kind === "directory") await this.readDirectory(handle, childPath, output);
      else if (isAudioFile(handle.name)) output.push({ file: await handle.getFile(), path: childPath });
    }
  }

  indexFiles(items, folderName) {
    const audioItems = items.filter(({ file }) => file && isAudioFile(file.name, file.type));
    this.tracks = audioItems.map(({ file, path }) => ({
      id: trackId(path, file),
      name: file.name.replace(/\.[^/.]+$/, ""),
      path,
      size: file.size,
      lastModified: file.lastModified,
      type: file.name.split(".").pop()?.toUpperCase() || "AUDIO",
    })).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    this.selectedTrack = null;
    this.trackFiles = new Map(audioItems.map(({ file, path }) => [trackId(path, file), file]));
    this.status.textContent = `${this.tracks.length} AUDIO TRACK${this.tracks.length === 1 ? "" : "S"} · ${folderName.toUpperCase()}`;
    this.render();
  }

  addToPlaylist(track) {
    const playlist = this.activePlaylist();
    if (!playlist || playlist.tracks.some((item) => item.id === track.id)) return;
    playlist.tracks.push({ ...track });
    this.persist();
    this.renderPlaylistTracks();
  }

  removeFromPlaylist(trackIdValue) {
    const playlist = this.activePlaylist();
    if (!playlist) return;
    playlist.tracks = playlist.tracks.filter((track) => track.id !== trackIdValue);
    this.persist();
    this.renderPlaylistTracks();
  }

  selectTrack(track) {
    if (!this.trackFiles.has(track.id)) {
      this.status.textContent = "TRACK UNAVAILABLE — REOPEN ITS ORIGINAL FOLDER AND ALLOW READ ACCESS";
      return;
    }
    this.selectedTrack = track;
    this.updateSelection();
    this.status.textContent = `SELECTED: ${track.name.toUpperCase()} — CLICK EITHER VINYL OR DRAG THE TITLE TO A DECK. ESC TO CANCEL.`;
  }

  updateSelection() {
    for (const list of [this.trackList, this.playlistList]) {
      for (const row of list.querySelectorAll('.library-track')) {
        const selected = row.dataset.trackId === this.selectedTrack?.id;
        row.classList.toggle('selected', selected);
        row.querySelector('.track-identity').setAttribute('aria-pressed', String(selected));
      }
    }
    for (const deck of Object.values(this.engine.decks)) {
      deck.platter.setAttribute('aria-label', this.selectedTrack
        ? `Load ${this.selectedTrack.name} into Deck ${deck.id.toUpperCase()}`
        : `Scrub Deck ${deck.id.toUpperCase()}`);
      deck.element.classList.toggle('load-ready', Boolean(this.selectedTrack));
    }
  }

  async loadDeck(track, deckId) {
    const file = this.trackFiles.get(track.id);
    if (!file) {
      this.status.textContent = "REOPEN THE MUSIC FOLDER TO LOAD THIS SAVED TRACK";
      return;
    }
    const loaded = await this.engine.decks[deckId].loadFile(file);
    if (loaded && this.selectedTrack?.id === track.id) {
      this.selectedTrack = null;
      this.updateSelection();
      this.status.textContent = `LOADED: ${track.name.toUpperCase()} · DECK ${deckId.toUpperCase()}`;
    }
    return loaded;
  }

  render() {
    this.playlistSelect.replaceChildren(...this.playlists.map((playlist) => {
      const option = document.createElement("option");
      option.value = playlist.id;
      option.textContent = playlist.name.toUpperCase();
      option.selected = playlist.id === this.activePlaylistId;
      return option;
    }));
    this.renderLibraryTracks();
    this.renderPlaylistTracks();
    this.updateSelection();
  }

  renderLibraryTracks() {
    const query = this.search.value.trim().toLowerCase();
    const visible = this.tracks.filter((track) => !query || track.name.toLowerCase().includes(query) || track.path.toLowerCase().includes(query));
    document.querySelector("#libraryCount").textContent = `${visible.length} / ${this.tracks.length} TRACKS`;
    if (!visible.length) {
      const message = this.tracks.length ? "No tracks match this search." : "No folder selected. Your audio stays on this device.";
      this.trackList.replaceChildren(this.emptyState(message));
      return;
    }
    const root = { folders: new Map(), tracks: [], count: 0 };
    for (const track of visible) {
      let node = root; node.count++;
      for (const part of track.path.split('/').slice(0, -1)) {
        if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), tracks: [], count: 0 });
        node = node.folders.get(part); node.count++;
      }
      node.tracks.push(track);
    }
    const render = (node, path = '') => {
      const children = [];
      for (const [name, folder] of node.folders) {
        const key = path + '/' + name;
        const details = document.createElement('details');
        details.open = query ? true : !this.closedFolders?.has(key);
        const summary = document.createElement('summary');
        summary.textContent = `${name} · ${folder.count} tracks`;
        details.append(summary, ...render(folder, key));
        details.addEventListener('toggle', () => {
          this.closedFolders ||= new Set();
          details.open ? this.closedFolders.delete(key) : this.closedFolders.add(key);
        });
        children.push(details);
      }
      return children.concat(node.tracks.map(track => this.trackRow(track, 'library')));
    };
    document.querySelector('#libraryCount').textContent = `${visible.length} / ${this.tracks.length} TRACKS`;
    this.trackList.replaceChildren(...render(root));
  }

  renderPlaylistTracks() {
    const playlist = this.activePlaylist();
    const tracks = playlist?.tracks || [];
    document.querySelector("#playlistCount").textContent = `${tracks.length} TRACK${tracks.length === 1 ? "" : "S"}`;
    if (!tracks.length) {
      this.playlistList.replaceChildren(this.emptyState("Add tracks from the music folder with +."));
      return;
    }
    this.playlistList.replaceChildren(...tracks.map((track) => this.trackRow(track, "playlist")));
  }

  trackRow(track, source) {
    const row = document.createElement("div");
    const available = this.trackFiles.has(track.id);
    row.className = `library-track${available ? "" : " unavailable"}`;
    row.setAttribute("role", "listitem");
    row.dataset.trackId = track.id;
    row.classList.toggle('selected', this.selectedTrack?.id === track.id);
    row.addEventListener('click', event => {
      if (!event.target.closest('.track-command')) this.selectTrack(track);
    });
    row.draggable = available;
    row.addEventListener('dragstart', event => {
      if (!available) { event.preventDefault(); return; }
      this.selectTrack(track);
      event.dataTransfer.setData('application/x-funk-track', track.id);
      event.dataTransfer.effectAllowed = 'copy';
    });

    const identity = document.createElement("button");
    identity.type = "button";
    identity.draggable = available;
    identity.setAttribute("aria-pressed", String(this.selectedTrack?.id === track.id));
    identity.className = "track-identity";
    const title = document.createElement("strong");
    title.textContent = track.name.toUpperCase();
    const meta = document.createElement("small");
    meta.textContent = `${track.type} · ${formatFileSize(track.size)}${available ? "" : " · REOPEN FOLDER"}`;
    identity.append(title, meta);
    row.append(identity);

    for (const deckId of ["a", "b"]) {
      const load = document.createElement("button");
      load.className = "track-command";
      load.type = "button";
      load.textContent = deckId.toUpperCase();
      load.title = `Load ${track.name} into Deck ${deckId.toUpperCase()}`;
      load.disabled = !available;
      load.addEventListener("click", () => this.loadDeck(track, deckId));
      row.append(load);
    }

    const action = document.createElement("button");
    action.type = "button";
    if (source === "library") {
      action.className = "track-command add";
      action.textContent = "+";
      action.title = `Add ${track.name} to ${this.activePlaylist()?.name || "playlist"}`;
      action.addEventListener("click", () => this.addToPlaylist(track));
    } else {
      action.className = "track-command remove";
      action.textContent = "−";
      action.title = `Remove ${track.name} from playlist`;
      action.addEventListener("click", () => this.removeFromPlaylist(track.id));
    }
    row.append(action);
    return row;
  }

  emptyState(message) {
    const empty = document.createElement("p");
    empty.className = "library-empty";
    empty.setAttribute("role","listitem");
    empty.textContent = message;
    return empty;
  }
}

class Deck {
  constructor(engine, element, channelElement) {
    this.engine = engine;
    this.context = engine.context;
    this.element = element;
    this.channelElement = channelElement;
    this.id = element.dataset.deck;
    this.buffer = null;
    this.source = null;
    this.offset = 0;
    this.startedAt = 0;
    this.playing = false;
    this.rate = 1;
    this.baseBpm = null;
    this.rpm = 33;
    this.zoom = 1;
    this.beatOffset = 0;
    this.transients = [];
    this.drag = null;
    this.sourceToken = 0;
    this.wavePeaks = [];
    this.lastWaveProgress = -1;
    this.cueActive = false;

    this.low = new BiquadFilterNode(this.context, { type: "lowshelf", frequency: 260 });
    this.mid = new BiquadFilterNode(this.context, { type: "peaking", frequency: 1200, Q: 0.72 });
    this.high = new BiquadFilterNode(this.context, { type: "highshelf", frequency: 4200 });
    this.filter = new BiquadFilterNode(this.context, { type: "allpass", frequency: 1200, Q: 0.7 });
    this.gain = new GainNode(this.context, { gain: 0.82 });
    this.cueSend = new GainNode(this.context, { gain: 0 });
    this.volume = new GainNode(this.context, { gain: 0.8 });
    this.mute = new GainNode(this.context, { gain: 1 });
    this.analyser = new AnalyserNode(this.context, { fftSize: 256, smoothingTimeConstant: 0.75 });
    this.crossfade = new GainNode(this.context, { gain: Math.SQRT1_2 });

    this.low.connect(this.mid).connect(this.high).connect(this.filter).connect(this.gain);
    this.gain.connect(this.cueSend).connect(engine.cueDeckBus);
    this.gain.connect(this.volume).connect(this.mute).connect(this.analyser).connect(this.crossfade).connect(engine.masterLow);

    this.pitchInput = element.querySelector('[data-role="pitch"]');
    this.bpmInput = element.querySelector('[data-role="bpm"]');
    this.syncButton = element.querySelector('[data-role="sync"]');
    this.seekInput = element.querySelector('[data-role="seek"]');
    this.playButton = element.querySelector('[data-role="play"]');
    this.rotor = element.querySelector('[data-role="rotor"]');
    this.platter = element.querySelector('[data-role="platter"]');
    this.canvas = element.querySelector('[data-role="waveform"]');
    this.meterBars = [...channelElement.querySelectorAll('[data-role="meter"] i')];
    this.meterData = new Uint8Array(this.analyser.fftSize);
    this.bindDeckControls();
    this.bindMixerControls();
    this.restoreOrientation();
  }

  bindDeckControls() {
    this.element.addEventListener('dragover', event => { event.preventDefault(); this.element.classList.add('drop-target'); });
    this.element.addEventListener('dragleave', () => this.element.classList.remove('drop-target'));
    this.element.addEventListener('drop', event => {
      event.preventDefault(); this.element.classList.remove('drop-target');
      const id = event.dataTransfer.getData('application/x-funk-track');
      const library = this.engine.library;
      if (id && library) return library.loadDeck(library.tracks.find(track => track.id === id) || { id, name: 'TRACK' }, this.id);
      else if (event.dataTransfer.files[0]) this.loadFile(event.dataTransfer.files[0]);
    });
    this.element.querySelector('[data-role="pitch-range"]').addEventListener('change', event => {
      const range = Number(event.target.value);
      this.pitchInput.min = -range; this.pitchInput.max = range;
      this.pitchInput.value = clamp(Number(this.pitchInput.value), -range, range);
      this.setPitch(Number(this.pitchInput.value));
    });
    this.element.querySelector('[data-role="zoom"]').addEventListener('input', event => {
      this.zoom = Number(event.target.value); this.drawWaveform(true);
    });
    this.element.querySelector('[data-role="needle-time"]').addEventListener('change', event => {
      if (this.buffer && Number.isFinite(Number(event.target.value))) this.seek(Number(event.target.value));
    });
    this.element.querySelector('[data-role="beat-mark"]').addEventListener('click', () => {
      this.beatOffset = this.position(); this.drawWaveform(true);
    });
    const fileInput = this.element.querySelector('[data-role="file"]');
    this.element.querySelector('[data-role="load"]').addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (event) => this.loadFile(event.target.files[0]));
    this.playButton.addEventListener("click", () => this.toggle());
    this.pitchInput.addEventListener("input", () => this.setPitch(Number(this.pitchInput.value)));
    this.bpmInput.addEventListener("change", () => {
      const bpm = Number(this.bpmInput.value);
      if (Number.isFinite(bpm) && bpm >= 40 && bpm <= 240) this.baseBpm = bpm / this.rate;
      this.updateBpmReadout();
    });
    this.syncButton.addEventListener("click", () => this.syncTempo());
    this.element.querySelector('[data-role="pitch-reset"]').addEventListener("click", () => {
      this.pitchInput.value = 0;
      this.setPitch(0);
    });
    this.seekInput.addEventListener("input", () => {
      if (!this.buffer) return;
      this.seek(Number(this.seekInput.value) * this.buffer.duration);
    });
    this.canvas.addEventListener("pointerdown", (event) => {
      if (!this.buffer) return;
      const bounds = this.canvas.getBoundingClientRect();
      const view = this.waveView();
      this.seek(view.start + clamp((event.clientX - bounds.left) / bounds.width, 0, 1) * view.span);
    });
    this.element.querySelectorAll("[data-speed]").forEach((button) => button.addEventListener("click", () => {
      this.rpm = Number(button.dataset.speed);
      this.setPitch(Number(this.pitchInput.value));
      this.element.querySelectorAll("[data-speed]").forEach((item) => item.classList.toggle("active", item === button));
    }));

    this.element.querySelector('[data-role="orientation"]').addEventListener("click", () => {
      this.setOrientation(this.element.classList.contains("sideways") ? "standard" : "sideways");
    });

    this.platter.addEventListener('click', () => {
      const library = this.engine.library;
      if (library?.selectedTrack) return library.loadDeck(library.selectedTrack, this.id);
    });
    this.platter.addEventListener('pointerdown', event => {
      if (this.engine.library?.selectedTrack || !this.buffer) return;
      event.preventDefault();
      this.platter.setPointerCapture(event.pointerId);
      const rect = this.platter.getBoundingClientRect();
      this.drag = { angle: Math.atan2(event.clientY - rect.top - rect.height / 2, event.clientX - rect.left - rect.width / 2), time: event.timeStamp, wasPlaying: this.playing };
      this.pause();
    });
    this.platter.addEventListener('pointermove', event => {
      if (!this.drag) return;
      const rect = this.platter.getBoundingClientRect();
      const angle = Math.atan2(event.clientY - rect.top - rect.height / 2, event.clientX - rect.left - rect.width / 2);
      const delta = Math.atan2(Math.sin(angle - this.drag.angle), Math.cos(angle - this.drag.angle));
      const seconds = delta / (2 * Math.PI) * 60 / (100 / 3);
      const elapsed = Math.max(.008, (event.timeStamp - this.drag.time) / 1000);
      this.scratch(seconds, elapsed);
      this.drag.angle = angle; this.drag.time = event.timeStamp;
    });
    const release = () => {
      if (!this.drag) return;
      const resume = this.drag.wasPlaying;
      this.stopScratch(); this.drag = null;
      if (resume) this.play();
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) this.platter.addEventListener(type, release);
  }

  stopScratch() {
    if (this.scratchSource) {
      try { this.scratchSource.stop(); } catch {}
      this.scratchSource.disconnect(); this.scratchSource = null;
    }
  }

  scratch(delta, elapsed) {
    this.stopScratch();
    if (Math.abs(delta) < .0001) return;
    const reverse = delta < 0;
    const rate = clamp(Math.abs(delta) / elapsed, .05, 12);
    const position = this.offset;
    const source = new AudioBufferSourceNode(this.context, { buffer: reverse ? this.reverseBuffer : this.buffer, playbackRate: rate });
    const envelope = new GainNode(this.context, { gain: 0 });
    const now = this.context.currentTime;
    const duration = Math.min(.1, Math.abs(delta) / rate);
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(1, now + Math.min(.003, duration / 3));
    envelope.gain.setValueAtTime(1, now + duration * .7);
    envelope.gain.linearRampToValueAtTime(0, now + duration);
    source.connect(envelope).connect(this.low);
    source.onended = () => { source.disconnect(); envelope.disconnect(); };
    source.start(now, clamp(reverse ? this.buffer.duration - position : position, 0, this.buffer.duration - 1 / this.buffer.sampleRate));
    source.stop(now + duration);
    this.scratchSource = source;
    this.offset = clamp(position + delta, 0, this.buffer.duration - 1 / this.buffer.sampleRate);
    this.drawWaveform(true);
  }

  bindMixerControls() {
    this.channelElement.querySelectorAll("[data-control]").forEach((control) => {
      if (control.tagName === "BUTTON") {
        control.addEventListener("click", () => {
          const active = control.getAttribute("aria-pressed") !== "true";
          control.setAttribute("aria-pressed", String(active));
          control.classList.toggle("on", active);
          this.applyMixerControl(control.dataset.control, active ? 1 : 0);
        });
      } else {
        control.addEventListener("input", () => this.applyMixerControl(control.dataset.control, Number(control.value)));
      }
    });
  }

  restoreOrientation() {
    let saved = "standard";
    try {
      saved = localStorage.getItem(`funk-psi-on.deck.${this.id}.orientation`) || localStorage.getItem(`twin-warm.deck.${this.id}.orientation`) || "standard";
    } catch {}
    this.setOrientation(saved, false);
  }

  setOrientation(mode, persist = true) {
    const sideways = mode === "sideways";
    const button = this.element.querySelector('[data-role="orientation"]');
    this.element.classList.toggle("sideways", sideways);
    button.setAttribute("aria-pressed", String(sideways));
    button.querySelector("strong").textContent = sideways ? "SIDEWAYS" : "STANDARD";
    button.setAttribute("aria-label", `Set Deck ${this.id.toUpperCase()} orientation. Current: ${sideways ? "sideways" : "standard"}`);
    if (persist) {
      try { localStorage.setItem(`funk-psi-on.deck.${this.id}.orientation`, sideways ? "sideways" : "standard"); } catch {}
    }
    requestAnimationFrame(() => this.drawWaveform(true));
  }

  applyMixerControl(name, value) {
    if (name === "gain") this.gain.gain.value = value;
    if (name === "volume") this.volume.gain.value = value;
    if (name === "mute") this.mute.gain.setTargetAtTime(value ? 0 : 1, this.context.currentTime, 0.008);
    if (name === "cue") {
      this.cueActive = Boolean(value);
      this.cueSend.gain.setTargetAtTime(this.cueActive ? 1 : 0, this.context.currentTime, 0.008);
      this.engine.noteCueState(this.cueActive, this.id);
    }
    if (name === "low") this.low.gain.value = value;
    if (name === "mid") this.mid.gain.value = value;
    if (name === "high") this.high.gain.value = value;
    if (name === "filter") {
      if (Math.abs(value) < 0.04) {
        this.filter.type = "allpass";
        this.filter.frequency.value = 1200;
      } else if (value < 0) {
        this.filter.type = "lowpass";
        this.filter.frequency.value = 80 * Math.pow(200, value + 1);
      } else {
        this.filter.type = "highpass";
        this.filter.frequency.value = 30 * Math.pow(200, value);
      }
    }
  }

  async loadFile(file) {
    if (!file) return false;
    if ((this.playing || this.drag?.wasPlaying) && !window.confirm(`Deck ${this.id.toUpperCase()} is playing. Replace its track with ${file.name}?`)) return false;
    const loadToken = this.loadToken = (this.loadToken || 0) + 1;
    try {
      this.stopScratch(); this.drag = null;
      this.stop();
      this.buffer = null; this.reverseBuffer = null; this.baseBpm = null;
      this.bpmInput.value = "";
      this.bpmInput.placeholder = "…";
      const bytes = await file.arrayBuffer();
      const decoded = await this.context.decodeAudioData(bytes);
      if (loadToken !== this.loadToken) return;
      this.buffer = decoded;
      this.reverseBuffer = this.context.createBuffer(decoded.numberOfChannels, decoded.length, decoded.sampleRate);
      for (let c = 0; c < decoded.numberOfChannels; c++) this.reverseBuffer.getChannelData(c).set(decoded.getChannelData(c).slice().reverse());
      this.baseBpm = null; this.beatOffset = 0;
      this.offset = 0;
      const cleanName = file.name.replace(/\.[^/.]+$/, "");
      this.element.querySelector('[data-role="title"]').textContent = cleanName.toUpperCase();
      this.element.querySelector('[data-role="file-meta"]').textContent = `${formatDuration(this.buffer.duration)} · ${Math.round(file.size / 1024 / 1024 * 10) / 10} MB`;
      this.makeWavePeaks();
      this.drawWaveform(true);
      this.updateReadout();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (loadToken !== this.loadToken) return;
      this.baseBpm = estimateBpm(this.buffer);
      this.beatOffset = this.transients[0] || 0;
      this.drawWaveform(true);
      this.bpmInput.placeholder = "—";
      this.updateBpmReadout();
      return true;
    } catch (error) {
      if (loadToken !== this.loadToken) return;
      this.element.querySelector('[data-role="title"]').textContent = "TRACK UNAVAILABLE — REOPEN FOLDER OR CHOOSE A SUPPORTED AUDIO FILE";
      this.bpmInput.placeholder = "—";
      console.error(error);
    }
  }

  play() {
    if (!this.buffer || this.playing) return;
    if (this.offset >= this.buffer.duration) this.offset = 0;
    const token = ++this.sourceToken;
    this.source = new AudioBufferSourceNode(this.context, { buffer: this.buffer, playbackRate: this.rate });
    this.source.connect(this.low);
    this.source.onended = () => {
      if (token !== this.sourceToken || !this.playing) return;
      this.offset = this.buffer.duration;
      this.source.disconnect(); this.source = null;
      this.playing = false;
      this.playButton.classList.remove("playing");
    };
    this.startedAt = this.context.currentTime;
    this.source.start(0, this.offset);
    this.playing = true;
    this.playButton.classList.add("playing");
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.position();
    this.playing = false;
    this.sourceToken++;
    this.source?.stop();
    this.source?.disconnect();
    this.source = null;
    this.playButton.classList.remove("playing");
  }

  stop() {
    this.pause();
    this.offset = 0;
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  seek(seconds) {
    const resume = this.playing;
    if (resume) this.pause();
    this.offset = clamp(seconds, 0, Math.max(0, this.buffer.duration - 1 / this.buffer.sampleRate));
    if (resume) this.play();
    this.updateReadout();
    this.drawWaveform(true);
  }

  setPitch(value) {
    const resume = this.playing;
    if (resume) this.pause();
    this.rate = (1 + value / 100) * (this.rpm === 45 ? 45 / (100 / 3) : 1);
    if (resume) this.play();
    const readout = this.element.querySelector('[data-role="pitch-readout"]');
    readout.textContent = `${value >= 0 ? "+" : ""}${value.toFixed(2)}`;
    this.updateBpmReadout();
    this.syncButton.classList.remove("synced", "limited");
    this.syncButton.textContent = "SYNC";
  }

  syncTempo() {
    const other = this.engine.decks[this.id === "a" ? "b" : "a"];
    const targetBpm = other?.currentBpm();
    if (!this.baseBpm || !targetBpm) {
      this.syncButton.textContent = "NO BPM";
      this.syncButton.classList.add("limited");
      window.setTimeout(() => { this.syncButton.textContent = "SYNC"; this.syncButton.classList.remove("limited"); }, 1300);
      return;
    }

    const requestedPitch = (targetBpm / this.baseBpm / (this.rpm === 45 ? 1.35 : 1) - 1) * 100;
    const range = Number(this.pitchInput.max);
    const pitch = clamp(requestedPitch, -range, range);
    this.pitchInput.value = pitch.toFixed(2);
    this.setPitch(pitch);
    if (Math.abs(requestedPitch) <= range) {
      const otherBeat = (other.position() - other.beatOffset) * other.baseBpm / 60;
      const ownBeat = (this.position() - this.beatOffset) * this.baseBpm / 60;
      let aligned = Math.round(ownBeat - otherBeat) + otherBeat;
      while (this.beatOffset + aligned * 60 / this.baseBpm < 0) aligned++;
      const period = 60 / this.baseBpm;
      let target = this.beatOffset + aligned * period;
      while (target >= this.buffer.duration) target -= period;
      if (target < 0) {
        this.syncButton.textContent = 'NO GRID';
        this.syncButton.classList.add('limited');
        return;
      }
      this.seek(target);
      if (other.playing && !this.playing) this.play();
    }
    this.syncButton.textContent = Math.abs(requestedPitch) > range ? "LIMIT" : "SYNCED";
    this.syncButton.classList.add(Math.abs(requestedPitch) > range ? "limited" : "synced");
  }

  currentBpm() {
    return this.baseBpm ? this.baseBpm * this.rate : null;
  }

  updateBpmReadout() {
    const bpm = this.currentBpm();
    this.bpmInput.value = bpm ? bpm.toFixed(1) : "";
  }

  position() {
    if (!this.buffer) return 0;
    if (!this.playing) return this.offset;
    return Math.min(this.buffer.duration, this.offset + (this.context.currentTime - this.startedAt) * this.rate);
  }

  updateReadout() {
    const duration = this.buffer?.duration || 0;
    const current = this.position();
    this.element.querySelector('[data-role="time-readout"]').textContent = `${formatDuration(current)} / ${formatDuration(duration)}`;
    this.seekInput.value = duration ? current / duration : 0;
    const needle = this.element.querySelector('[data-role="needle-time"]');
    needle.max = duration;
    if (document.activeElement !== needle) needle.value = current.toFixed(3);
  }

  makeWavePeaks() {
    const data = this.buffer.getChannelData(0);
    const bins = Math.min(data.length, Math.ceil(this.buffer.duration * 200));
    const step = Math.max(1, Math.floor(data.length / bins));
    this.wavePeaks = new Float32Array(bins);
    for (let bin = 0; bin < bins; bin++) {
      let peak = 0;
      const start = Math.floor(bin * data.length / bins);
      const sampleStep = 1;
      for (let i = 0; i < Math.ceil(data.length / bins); i += sampleStep) peak = Math.max(peak, Math.abs(data[start + i] || 0));
      this.wavePeaks[bin] = peak;
    }
    this.transients = [];
    for (let i = 1; i < bins; i++) {
      if (this.wavePeaks[i] > .12 && this.wavePeaks[i] > this.wavePeaks[i-1] * 2 &&
          i / bins * this.buffer.duration - (this.transients.at(-1) ?? -1) > .08) this.transients.push(i / bins * this.buffer.duration);
    }
  }

  waveView() {
    const span = this.buffer.duration / this.zoom;
    return { span, start: clamp(this.position() - span / 2, 0, this.buffer.duration - span) };
  }

  drawWaveform(force = false) {
    if (!this.buffer || !this.wavePeaks.length) return;
    const progress = this.buffer.duration ? this.position() / this.buffer.duration : 0;
    if (!force && Math.abs(progress - this.lastWaveProgress) < 0.001 / this.zoom) return;
    this.lastWaveProgress = progress;

    const canvas = this.canvas;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.max(300, Math.floor(canvas.clientWidth * ratio));
    const height = Math.floor(68 * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#77756f";
    ctx.fillRect(0, 0, width, height);

    const center = height / 2;
    const view = this.waveView();
    const playhead = (this.position() - view.start) / view.span * width;
    for (let x = 0; x < width; x += Math.max(2, Math.floor(2 * ratio))) {
      const peakIndex = Math.min(this.wavePeaks.length - 1, Math.floor((view.start + x / width * view.span) / this.buffer.duration * this.wavePeaks.length));
      const endIndex = Math.min(this.wavePeaks.length, Math.ceil((view.start + (x + Math.max(2, Math.floor(2 * ratio))) / width * view.span) / this.buffer.duration * this.wavePeaks.length));
      let peak = this.wavePeaks[peakIndex];
      for (let i = peakIndex + 1; i < endIndex; i++) peak = Math.max(peak, this.wavePeaks[i]);
      const bar = Math.max(ratio, peak * height * 0.88);
      ctx.fillStyle = x <= playhead ? "#ff6a2b" : "#242422";
      ctx.fillRect(x, center - bar / 2, Math.max(1, ratio), bar);
    }

    if (this.baseBpm) {
      const beat = 60 / this.baseBpm;
      ctx.fillStyle = '#9fd36b';
      for (let t = this.beatOffset + Math.ceil((view.start - this.beatOffset) / beat) * beat; t < view.start + view.span; t += beat) ctx.fillRect((t - view.start) / view.span * width, 0, ratio, height * .25);
    }
    ctx.fillStyle = '#ffe09a';
    for (const t of this.transients) if (t >= view.start && t <= view.start + view.span) ctx.fillRect((t - view.start) / view.span * width, height * .8, ratio, height * .2);
    ctx.fillStyle = "rgba(232,229,220,.45)";
    ctx.fillRect(0, center, width, Math.max(1, ratio));
    ctx.fillStyle = "#f3eee3";
    ctx.fillRect(Math.max(0, playhead - ratio), 0, Math.max(2, ratio * 1.5), height);
  }

  renderFrame() {
    this.updateReadout();
    const angle = this.position() * 200;
    const fraction = this.buffer ? this.position() / this.buffer.duration : 0;
    this.element.querySelector(".tonearm").style.transform = `rotate(${(this.element.classList.contains("sideways") ? 83 : -2) + fraction * 24}deg)`;
    this.rotor.style.transform = `rotate(${angle}deg)`;
    this.analyser.getByteTimeDomainData(this.meterData);
    lightMeter(this.meterBars, rms(this.meterData));
    this.drawWaveform();
  }
}

function estimateBpm(buffer) {
  const sampleRate = buffer.sampleRate;
  const channels = Math.min(2, buffer.numberOfChannels);
  const sampleCount = Math.min(buffer.length, Math.floor(sampleRate * 90));
  const hop = 512;
  const frames = Math.floor(sampleCount / hop);
  if (frames < 80) return null;

  const energies = new Float32Array(frames);
  const channelData = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * hop;
    let energy = 0;
    for (let i = 0; i < hop; i += 8) {
      let sample = 0;
      for (let channel = 0; channel < channels; channel++) sample += Math.abs(channelData[channel][start + i] || 0);
      energy += sample / channels;
    }
    energies[frame] = energy;
  }

  const onsets = new Float32Array(frames);
  let onsetMean = 0;
  for (let i = 1; i < frames; i++) {
    onsets[i] = Math.max(0, energies[i] - energies[i - 1]);
    onsetMean += onsets[i];
  }
  onsetMean /= frames;
  for (let i = 0; i < frames; i++) onsets[i] = Math.max(0, onsets[i] - onsetMean * 0.7);

  const minLag = Math.max(1, Math.floor(sampleRate * 60 / (180 * hop)));
  const maxLag = Math.ceil(sampleRate * 60 / (70 * hop));
  let bestLag = 0;
  let bestScore = -Infinity;
  const scores = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = lag; i < frames; i++) score += onsets[i] * onsets[i - lag];
    const bpm = sampleRate * 60 / (lag * hop);
    const clubBias = 1 - Math.min(0.12, Math.abs(bpm - 128) / 1000);
    score *= clubBias;
    scores[lag] = score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  if (!bestLag || bestScore <= 0) return null;
  if (bestScore <= 0) return null;
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const left = scores[bestLag - 1];
    const center = scores[bestLag];
    const right = scores[bestLag + 1];
    const denominator = left - 2 * center + right;
    if (denominator) refinedLag += clamp(0.5 * (left - right) / denominator, -0.5, 0.5);
  }
  return Math.round(sampleRate * 600 / (refinedLag * hop)) / 10;
}

function bindKnobVisuals() {
  document.querySelectorAll(".knob-shell input").forEach((input) => {
    const update = () => {
      const min = Number(input.min);
      const max = Number(input.max);
      const normalized = (Number(input.value) - min) / (max - min);
      input.parentElement.style.setProperty("--turn", `${-135 + normalized * 270}deg`);
    };
    input.addEventListener("input", update);
    update();
  });
}

function rms(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const sample = (data[i] - 128) / 128;
    sum += sample * sample;
  }
  return Math.sqrt(sum / data.length);
}

function lightMeter(bars, level) {
  const lit = Math.round(clamp(level * 22, 0, 1) * bars.length);
  bars.forEach((bar, index) => bar.classList.toggle("on", index < lit));
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "00:00";
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

function isAudioFile(name, mimeType = "") {
  if (mimeType.startsWith("audio/")) return true;
  return /\.(mp3|wav|wave|aif|aiff|flac|m4a|aac|ogg|opus)$/i.test(name);
}

function trackId(path, file) {
  return `${path}::${file.size}::${file.lastModified}`;
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${Math.max(0.1, Math.round(bytes / 1024 / 1024 * 10) / 10)} MB`;
}

function safeFileName(value) {
  return value
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "mix-session";
}

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }

const engine = new AudioEngine();
const musicLibrary = new MusicLibrary(engine);
const gate = document.querySelector("#audioGate");
const power = document.querySelector("#audioPower");

async function powerOn() {
  await engine.start();
  gate.classList.add("hidden");
  document.body.classList.add("audio-on");
  power.classList.add("on");
  power.textContent = "AUDIO ON";
}

document.querySelector("#gateStart").addEventListener("click", powerOn);
power.addEventListener("click", powerOn);
window.addEventListener("resize", () => Object.values(engine.decks).forEach((deck) => deck.drawWaveform(true)));
bindKnobVisuals();
