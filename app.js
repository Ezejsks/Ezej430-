import { FlashCorruptor } from './corruptor.js';

const themeToggle = document.querySelector('#theme-toggle');
const themeSetting = document.querySelector('#theme-setting');
const settingsDialog = document.querySelector('#settings-dialog');
const recentSetting = document.querySelector('#recent-setting');
const keyboardSetting = document.querySelector('#keyboard-setting');
const keyboardOpen = document.querySelector('#keyboard-open');
const fullKeyboard = document.querySelector('#full-keyboard');
const fullUiSetting = document.querySelector('#full-ui-setting');
function setTheme(theme) {
  document.body.dataset.theme = theme;
  const light = theme === 'light';
  themeToggle.textContent = light ? '☾' : '☼';
  themeToggle.setAttribute('aria-label', light ? 'Switch to dark mode' : 'Switch to light mode');
  themeToggle.title = light ? 'Switch to dark mode' : 'Switch to light mode';
  if (themeSetting) themeSetting.value = theme;
  try { localStorage.setItem('flashbox-theme', theme); } catch {}
}
let savedTheme = 'dark';
try { savedTheme = localStorage.getItem('flashbox-theme') === 'light' ? 'light' : 'dark'; } catch {}
setTheme(savedTheme);
themeToggle.addEventListener('click', () => setTheme(document.body.dataset.theme === 'light' ? 'dark' : 'light'));
themeSetting.addEventListener('change', () => setTheme(themeSetting.value));
document.querySelector('#settings-open').addEventListener('click', () => settingsDialog.showModal());
document.querySelector('#settings-close').addEventListener('click', () => settingsDialog.close());
settingsDialog.addEventListener('click', event => { if (event.target === settingsDialog) settingsDialog.close(); });

const input = document.querySelector('#file-input');
const filesButton = document.querySelector('#project-files-button');
const gameLibrary = document.querySelector('#game-library');
const recentGames = document.querySelector('#recent-games');
const recentList = document.querySelector('#recent-list');
const gameFilter = document.querySelector('#game-filter');
const filterEmpty = document.querySelector('#filter-empty');
const RECENT_DB = 'flashbox-recent-games';
const customGames = document.querySelector('#custom-games');
const customList = document.querySelector('#custom-list');
const customSwfInput = document.querySelector('#custom-swf-input');
const customSwfStatus = document.querySelector('#custom-swf-status');
let recentEnabled = true;
let startFullUi = false;
let fullKeyboardEnabled = false;
try {
  recentEnabled = localStorage.getItem('flashbox-show-recent') !== 'false';
  startFullUi = localStorage.getItem('flashbox-full-controls') === 'true';
  fullKeyboardEnabled = localStorage.getItem('flashbox-full-keyboard') === 'true';
} catch {}
recentSetting.checked = recentEnabled;
fullUiSetting.checked = startFullUi;
keyboardSetting.checked = fullKeyboardEnabled;
keyboardOpen.hidden = !fullKeyboardEnabled;
keyboardSetting.addEventListener('change', () => {
  fullKeyboardEnabled = keyboardSetting.checked;
  keyboardOpen.hidden = !fullKeyboardEnabled;
  if (!fullKeyboardEnabled) setFullKeyboardOpen(false);
  try { localStorage.setItem('flashbox-full-keyboard', String(fullKeyboardEnabled)); } catch {}
});
recentSetting.addEventListener('change', () => {
  recentEnabled = recentSetting.checked;
  try { localStorage.setItem('flashbox-show-recent', String(recentEnabled)); } catch {}
  applyGameFilter();
});
fullUiSetting.addEventListener('change', () => {
  startFullUi = fullUiSetting.checked;
  try { localStorage.setItem('flashbox-full-controls', String(startFullUi)); } catch {}
  setFullUi(startFullUi);
});
let recentDB;
function openRecentDB() {
  if (recentDB) return Promise.resolve(recentDB);
  if (!('indexedDB' in window)) return Promise.reject(new Error('Local storage unavailable'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(RECENT_DB, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'name' });
      if (!db.objectStoreNames.contains('custom')) db.createObjectStore('custom', { keyPath: 'name' });
    };
    request.onsuccess = () => { recentDB = request.result; resolve(recentDB); };
    request.onerror = () => reject(request.error);
  });
}
function renderRecentGames(games) {
  recentList.replaceChildren();
  recentGames.hidden = !recentEnabled || games.length === 0;
  for (const game of games) {
    const button = document.createElement('button');
    button.className = 'library-button';
    button.type = 'button';
    button.textContent = game.name.replace(/\.swf$/i, '');
    button.title = game.name;
    button.setAttribute('aria-label', 'Open recent game ' + game.name);
    button.addEventListener('click', async () => {
      try {
        await loadGame(new File([game.bytes], game.name, { type: 'application/x-shockwave-flash' }));
        gameLibrary.hidden = true;
        filesButton.setAttribute('aria-expanded', 'false');
        filesButton.querySelector('span').textContent = '▾';
      } catch (error) { showError(error?.message || 'This recent game could not be opened.'); }
    });
    recentList.append(button);
  }
  applyGameFilter();
}
async function refreshRecentGames() {
  try {
    const db = await openRecentDB();
    const games = await new Promise((resolve, reject) => {
      const request = db.transaction('games').objectStore('games').getAll();
      request.onsuccess = () => resolve(request.result.sort((a, b) => b.openedAt - a.openedAt));
      request.onerror = () => reject(request.error);
    });
    renderRecentGames(games);
  } catch { /* Recent games are a convenience; never block the player. */ }
}
async function rememberGame(file, bytes) {
  try {
    const db = await openRecentDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('games', 'readwrite');
      const store = tx.objectStore('games');
      const request = store.getAll();
      request.onsuccess = () => {
        const record = { name: file.name, bytes: bytes.slice().buffer, openedAt: Date.now() };
        const games = [record, ...request.result.filter(game => game.name !== file.name)]
          .sort((a, b) => b.openedAt - a.openedAt).slice(0, 5);
        store.clear();
        games.forEach(game => store.put(game));
      };
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    await refreshRecentGames();
  } catch { /* Storage quota or privacy settings should not interrupt play. */ }
}
void refreshRecentGames();
async function refreshCustomGames() {
  try {
    const db = await openRecentDB();
    const games = await new Promise((resolve, reject) => {
      const request = db.transaction('custom').objectStore('custom').getAll();
      request.onsuccess = () => resolve(request.result.sort((a, b) => a.name.localeCompare(b.name)));
      request.onerror = () => reject(request.error);
    });
    customList.replaceChildren();
    customGames.hidden = games.length === 0;
    for (const game of games) {
      const button = document.createElement('button');
      button.className = 'library-button';
      button.type = 'button';
      button.textContent = game.name.replace(/\.swf$/i, '');
      button.title = game.name;
      button.setAttribute('aria-label', 'Open ' + game.name);
      button.addEventListener('click', async () => {
        try {
          await loadGame(new File([game.bytes], game.name, { type: 'application/x-shockwave-flash' }));
          gameLibrary.hidden = true;
          filesButton.setAttribute('aria-expanded', 'false');
          filesButton.querySelector('span').textContent = '▾';
        } catch (error) { showError(error?.message || 'This SWF could not be opened.'); }
      });
      customList.append(button);
    }
    applyGameFilter();
  } catch { customSwfStatus.textContent = 'Could not load your saved SWFs on this device.'; }
}
void refreshCustomGames();
document.querySelector('#add-swf-button').addEventListener('click', () => customSwfInput.click());
customSwfInput.addEventListener('change', async () => {
  const file = customSwfInput.files?.[0];
  customSwfInput.value = '';
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.swf')) {
    customSwfStatus.textContent = 'Choose a .swf file.';
    return;
  }
  customSwfStatus.textContent = 'Saving ' + file.name + '…';
  try {
    const db = await openRecentDB();
    const bytes = await file.arrayBuffer();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('custom', 'readwrite');
      tx.objectStore('custom').put({ name: file.name, bytes, addedAt: Date.now() });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    customSwfStatus.textContent = file.name + ' added to Project Files.';
    await refreshCustomGames();
  } catch (error) {
    customSwfStatus.textContent = error?.name === 'QuotaExceededError' ? 'Not enough device storage for that SWF.' : 'Could not save this SWF on this device.';
  }
});
function applyGameFilter() {
  const query = gameFilter.value.trim().toLocaleLowerCase();
  const buttons = [...gameLibrary.querySelectorAll('.library-button')];
  let visible = 0;
  let visibleRecent = 0;
  for (const button of buttons) {
    const matches = !query || (button.textContent + ' ' + (button.dataset.gameName || '')).toLocaleLowerCase().includes(query);
    button.hidden = !matches;
    if (matches) {
      visible++;
      if (button.parentElement === recentList) visibleRecent++;
    }
  }
  recentGames.hidden = !recentEnabled || recentList.children.length === 0 || (Boolean(query) && visibleRecent === 0);
  customGames.hidden = customList.children.length === 0 || (Boolean(query) && ![...customList.children].some(button => !button.hidden));
  filterEmpty.hidden = !query || visible > 0;
}
gameFilter.addEventListener('input', applyGameFilter);
filesButton.addEventListener('click', () => {
  const isOpen = !gameLibrary.hidden;
  gameLibrary.hidden = isOpen;
  filesButton.setAttribute('aria-expanded', String(!isOpen));
  filesButton.querySelector('span').textContent = isOpen ? '▾' : '▴';
});
const stage = document.querySelector('#stage');
const mount = document.querySelector('#player-mount');
const emptyState = document.querySelector('#empty-state');
const gameBar = document.querySelector('#game-bar');
const gameControls = document.querySelector('#game-controls');
const uiModeToggle = document.querySelector('#ui-mode-toggle');
const filename = document.querySelector('#filename');
const errorBox = document.querySelector('#error');
const impactRange = document.querySelector('#corrupt-range');
const impactValue = document.querySelector('#corrupt-value');
const corruptButton = document.querySelector('#corrupt-button');
const modeResult = document.querySelector('#mode-result');
const touchControls = document.querySelector('#touch-controls');
const touchCursor = document.querySelector('#touch-cursor');
const drawLayer = document.querySelector('#draw-layer');
const drawToggle = document.querySelector('#draw-toggle');
const clearDrawingButton = document.querySelector('#clear-drawing');
const drawContext = drawLayer.getContext('2d');
const canDraw = matchMedia('(min-width: 761px) and (pointer: fine)').matches;
let drawingMode = false;
let drawPointerId = null;
const corruptor = new FlashCorruptor();
const postPanel = document.querySelector('#post-corruption');
const postButton = document.querySelector('#post-button');
const postStatus = document.querySelector('#post-status');
const postFilename = document.querySelector('#post-filename');
let currentFileName = '';
let isCorrupted = false;
let activePlayer = null;
const heldKeys = new Map();

// Keep the first view compact; the full set of target controls remains one click away.
function setFullUi(enabled) {
  gameControls.classList.toggle('simple-ui', !enabled);
  gameControls.classList.toggle('full-ui', enabled);
  uiModeToggle.setAttribute('aria-pressed', String(enabled));
  uiModeToggle.textContent = enabled ? 'Simple UI' : 'Full UI';
}
setFullUi(startFullUi);
uiModeToggle.addEventListener('click', () => {
  const enabled = gameControls.classList.contains('simple-ui');
  setFullUi(enabled);
  startFullUi = enabled;
  fullUiSetting.checked = enabled;
  try { localStorage.setItem('flashbox-full-controls', String(enabled)); } catch {}
});

const openPicker = () => input.click();
document.addEventListener('keydown', event => {
  const target = event.target;
  const editing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o' && !event.altKey && !editing) {
    event.preventDefault();
    openPicker();
  }
});
document.querySelector('#choose-button').addEventListener('click', openPicker);
document.querySelector('#replace-button').addEventListener('click', openPicker);
input.addEventListener('change', () => {
  const file = input.files?.[0];
  if (file) loadGame(file);
  input.value = '';
});

document.querySelectorAll('[data-game-path]').forEach(button => {
  button.addEventListener('click', async () => {
    errorBox.hidden = true;
    try {
      const response = await fetch(button.dataset.gamePath);
      if (!response.ok) throw new Error('This built-in game could not be loaded.');
      const blob = await response.blob();
      await loadGame(new File([blob], button.dataset.gameName, { type: 'application/x-shockwave-flash' }));
      gameLibrary.hidden = true;
      filesButton.setAttribute('aria-expanded', 'false');
      filesButton.querySelector('span').textContent = '▾';
    } catch (error) {
      showError(error?.message || 'This built-in game could not be loaded.');
    }
  });
});

async function loadGame(file) {
  errorBox.hidden = true;
  if (!file.name.toLowerCase().endsWith('.swf')) {
    showError('That file is not a SWF game. Choose a .swf file.');
    return;
  }
  try {
    if (!window.RufflePlayer) throw new Error('The Flash player could not load. Check your connection and try again.');
    currentFileName = file.name;
    clearDrawing();
    resizeDrawLayer();
    const originalBytes = await corruptor.loadFile(file);
    filename.textContent = currentFileName;
    impactRange.value = '25';
    impactValue.value = '25%';
    modeResult.textContent = '';
    isCorrupted = false;
    postPanel.hidden = true;
    postStatus.textContent = '';
    emptyState.hidden = true;
    mount.hidden = false;
    gameBar.hidden = false;
    gameControls.hidden = false;
    await playBytes(originalBytes);
    void rememberGame(file, originalBytes);
  } catch (error) {
    showError(error?.message || 'This game could not be opened.');
  }
}

async function playBytes(bytes) {
  releaseAllGameKeys();
  mount.replaceChildren();
  const player = window.RufflePlayer.newest().createPlayer();
  player.setAttribute('aria-label', currentFileName);
  player.tabIndex = 0;
  player.style.width = '100%';
  player.style.height = '100%';
  activePlayer = player;
  mount.appendChild(player);
  attachTouchMouse(player);
  touchControls.hidden = false;
  await player.load({ data: bytes, name: currentFileName });
}

function resizeDrawLayer() {
  const rect = stage.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const oldCanvas = document.createElement('canvas');
  oldCanvas.width = drawLayer.width;
  oldCanvas.height = drawLayer.height;
  if (oldCanvas.width && oldCanvas.height) oldCanvas.getContext('2d').drawImage(drawLayer, 0, 0);
  drawLayer.width = Math.max(1, Math.round(rect.width * ratio));
  drawLayer.height = Math.max(1, Math.round(rect.height * ratio));
  drawContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (oldCanvas.width && oldCanvas.height) drawContext.drawImage(oldCanvas, 0, 0, rect.width, rect.height);
}
function clearDrawing() {
  drawContext.clearRect(0, 0, drawLayer.width, drawLayer.height);
  setDrawingMode(false);
}
function setDrawingMode(enabled) {
  drawingMode = enabled;
  stage.classList.toggle('drawing', enabled);
  drawToggle.setAttribute('aria-pressed', String(enabled));
  drawToggle.textContent = enabled ? 'Finish drawing' : 'Draw over game';
  clearDrawingButton.hidden = !enabled;
}
if (canDraw) {
  drawToggle.hidden = false;
  drawToggle.addEventListener('click', () => setDrawingMode(!drawingMode));
  clearDrawingButton.addEventListener('click', () => {
    const rect = stage.getBoundingClientRect();
    drawContext.clearRect(0, 0, rect.width, rect.height);
  });
  drawLayer.addEventListener('pointerdown', event => {
    if (!drawingMode || event.button !== 0) return;
    event.preventDefault();
    drawPointerId = event.pointerId;
    drawLayer.setPointerCapture(event.pointerId);
    const rect = drawLayer.getBoundingClientRect();
    drawContext.beginPath();
    drawContext.moveTo(event.clientX - rect.left, event.clientY - rect.top);
  });
  drawLayer.addEventListener('pointermove', event => {
    if (!drawingMode || event.pointerId !== drawPointerId) return;
    const rect = drawLayer.getBoundingClientRect();
    drawContext.lineTo(event.clientX - rect.left, event.clientY - rect.top);
    drawContext.strokeStyle = '#f2c95c';
    drawContext.lineWidth = 5;
    drawContext.lineCap = 'round';
    drawContext.lineJoin = 'round';
    drawContext.stroke();
  });
  const finishDrawing = event => {
    if (event.pointerId === drawPointerId) drawPointerId = null;
  };
  drawLayer.addEventListener('pointerup', finishDrawing);
  drawLayer.addEventListener('pointercancel', finishDrawing);
  window.addEventListener('resize', resizeDrawLayer);
  document.addEventListener('fullscreenchange', resizeDrawLayer);
}

// Keep native touch/pointer input intact while adding a virtual mouse hover.
// The browser still emits its normal compatibility mouse down/up/click events.
function attachTouchMouse(player) {
  let activeTouchId = null;
  const moveMouse = source => {
    const stageRect = stage.getBoundingClientRect();
    touchCursor.style.left = (source.clientX - stageRect.left) + 'px';
    touchCursor.style.top = (source.clientY - stageRect.top) + 'px';
    touchCursor.classList.add('visible');
    player.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true, cancelable: true, view: window,
      clientX: source.clientX, clientY: source.clientY,
      screenX: source.screenX, screenY: source.screenY,
      buttons: 0
    }));
  };
  player.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    activeTouchId = event.pointerId;
    moveMouse(event);
  });
  window.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' && event.pointerId === activeTouchId) moveMouse(event);
  });
  const endTouch = event => {
    if (event.pointerType !== 'touch' || event.pointerId !== activeTouchId) return;
    moveMouse(event);
    activeTouchId = null;
  };
  window.addEventListener('pointerup', endTouch);
  window.addEventListener('pointercancel', endTouch);
}
const keyCodes = { Escape:27, Backspace:8, Tab:9, Enter:13, ShiftLeft:16, ShiftRight:16, ControlLeft:17, ControlRight:17, AltLeft:18, AltRight:18, CapsLock:20, Space:32, PageUp:33, PageDown:34, End:35, Home:36, ArrowLeft:37, ArrowUp:38, ArrowRight:39, ArrowDown:40, Insert:45, Delete:46, MetaLeft:91, MetaRight:92, ContextMenu:93, PrintScreen:44, ScrollLock:145, Pause:19, NumLock:144, NumpadMultiply:106, NumpadAdd:107, NumpadSubtract:109, NumpadDecimal:110, NumpadDivide:111, NumpadEnter:13, Backquote:192, Minus:189, Equal:187, BracketLeft:219, BracketRight:221, Backslash:220, Semicolon:186, Quote:222, Comma:188, Period:190, Slash:191 };
for (let n = 1; n <= 12; n++) keyCodes['F' + n] = 111 + n;
for (let n = 0; n <= 9; n++) { keyCodes['Digit' + n] = 48 + n; keyCodes['Numpad' + n] = 96 + n; }
for (let n = 0; n < 26; n++) keyCodes['Key' + String.fromCharCode(65 + n)] = 65 + n;
function gameKeyValue(code) {
  if (code === 'Space') return ' ';
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  if (code.startsWith('Digit')) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
  const values = { Backquote: String.fromCharCode(96), Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: String.fromCharCode(92), Semicolon: ';', Quote: String.fromCharCode(39), Comma: ',', Period: '.', Slash: '/', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control', ControlRight: 'Control', AltLeft: 'Alt', AltRight: 'Alt', MetaLeft: 'Meta', MetaRight: 'Meta', NumpadMultiply: '*', NumpadAdd: '+', NumpadSubtract: '-', NumpadDecimal: '.', NumpadDivide: '/', NumpadEnter: 'Enter' };
  return values[code] || code;
}
function dispatchGameKey(code, type) {
  if (!activePlayer) return;
  const key = gameKeyValue(code);
  activePlayer.dispatchEvent(new KeyboardEvent(type, {
    key, code, keyCode: keyCodes[code] || 0, which: keyCodes[code] || 0,
    bubbles: true, cancelable: true
  }));
}
function pressGameKey(code, pointerId) {
  let pointers = heldKeys.get(code);
  if (!pointers) {
    pointers = new Set();
    heldKeys.set(code, pointers);
    dispatchGameKey(code, 'keydown');
  }
  pointers.add(pointerId);
}
function releaseGameKey(code, pointerId) {
  const pointers = heldKeys.get(code);
  if (!pointers) return;
  pointers.delete(pointerId);
  if (pointers.size === 0) {
    heldKeys.delete(code);
    dispatchGameKey(code, 'keyup');
  }
}
function releaseAllGameKeys() {
  for (const code of heldKeys.keys()) dispatchGameKey(code, 'keyup');
  heldKeys.clear();
  document.querySelectorAll('.touch-controls .is-pressed').forEach(button => button.classList.remove('is-pressed'));
}

const touchDefaults = document.querySelector('#touch-defaults');
const keyboardRows = [
  [['Escape','Esc',1.2],['F1','F1'],['F2','F2'],['F3','F3'],['F4','F4'],['F5','F5'],['F6','F6'],['F7','F7'],['F8','F8'],['F9','F9'],['F10','F10'],['F11','F11'],['F12','F12'],['PrintScreen','Prt'],['ScrollLock','Scr'],['Pause','Pau']],
  [['Backquote','~'],['Digit1','1'],['Digit2','2'],['Digit3','3'],['Digit4','4'],['Digit5','5'],['Digit6','6'],['Digit7','7'],['Digit8','8'],['Digit9','9'],['Digit0','0'],['Minus','−'],['Equal','='],['Backspace','⌫',1.5]],
  [['Tab','Tab',1.35],['KeyQ','Q'],['KeyW','W'],['KeyE','E'],['KeyR','R'],['KeyT','T'],['KeyY','Y'],['KeyU','U'],['KeyI','I'],['KeyO','O'],['KeyP','P'],['BracketLeft','['],['BracketRight',']'],['Backslash','\\',1.3]],
  [['CapsLock','Caps',1.6],['KeyA','A'],['KeyS','S'],['KeyD','D'],['KeyF','F'],['KeyG','G'],['KeyH','H'],['KeyJ','J'],['KeyK','K'],['KeyL','L'],['Semicolon',';'],['Quote',"'"],['Enter','Enter',1.7]],
  [['ShiftLeft','Shift',1.9],['KeyZ','Z'],['KeyX','X'],['KeyC','C'],['KeyV','V'],['KeyB','B'],['KeyN','N'],['KeyM','M'],['Comma',','],['Period','.'],['Slash','/'],['ShiftRight','Shift',1.9]],
  [['ControlLeft','Ctrl',1.3],['MetaLeft','Win',1.1],['AltLeft','Alt',1.1],['Space','Space',5],['AltRight','Alt',1.1],['ContextMenu','Menu',1.2],['ControlRight','Ctrl',1.3]],
  [['Insert','Ins'],['Home','Home'],['PageUp','PgUp'],['Delete','Del'],['End','End'],['PageDown','PgDn'],['ArrowUp','↑']],
  [['ArrowLeft','←'],['ArrowDown','↓'],['ArrowRight','→']],
  [['NumLock','Num'],['NumpadDivide','÷'],['NumpadMultiply','×'],['NumpadSubtract','−']],
  [['Numpad7','7'],['Numpad8','8'],['Numpad9','9'],['NumpadAdd','+']],
  [['Numpad4','4'],['Numpad5','5'],['Numpad6','6']],
  [['Numpad1','1'],['Numpad2','2'],['Numpad3','3'],['NumpadEnter','Enter']],
  [['Numpad0','0',2],['NumpadDecimal','.']]
];
const keyboardBar = document.createElement('div');
keyboardBar.className = 'keyboard-toolbar';
const keyboardTitle = document.createElement('span');
keyboardTitle.textContent = 'Full keyboard';
const keyboardClose = document.createElement('button');
keyboardClose.type = 'button';
keyboardClose.className = 'keyboard-close';
keyboardClose.textContent = 'Done';
keyboardClose.addEventListener('click', () => setFullKeyboardOpen(false));
keyboardBar.append(keyboardTitle, keyboardClose);
const keyboardGrid = document.createElement('div');
keyboardGrid.className = 'keyboard-grid';
keyboardRows.forEach(rowKeys => {
  const row = document.createElement('div');
  row.className = 'keyboard-row';
  rowKeys.forEach(([code, label, weight = 1]) => {
    const key = document.createElement('button');
    key.type = 'button';
    key.className = 'full-key';
    key.dataset.gameKey = code;
    key.textContent = label;
    key.setAttribute('aria-label', label === 'Space' ? 'Space bar' : label);
    key.style.setProperty('--key-weight', weight);
    row.append(key);
  });
  keyboardGrid.append(row);
});
fullKeyboard.append(keyboardBar, keyboardGrid);
function setFullKeyboardOpen(open) {
  touchControls.classList.toggle('keyboard-open', open);
  touchDefaults.hidden = open;
  fullKeyboard.hidden = !open;
  keyboardOpen.setAttribute('aria-expanded', String(open));
  keyboardOpen.setAttribute('aria-label', open ? 'Full keyboard open' : 'Show full keyboard');
  keyboardOpen.title = open ? 'Full keyboard open' : 'Show full keyboard';
  if (!open) releaseAllGameKeys();
}
keyboardOpen.addEventListener('click', () => setFullKeyboardOpen(true));
function bindTouchKey(button) {
  const code = button.dataset.gameKey;
  button.addEventListener('pointerdown', event => {
    event.preventDefault();
    button.classList.add('is-pressed');
    try { button.setPointerCapture(event.pointerId); } catch {}
    pressGameKey(code, event.pointerId);
  });
  const release = event => {
    if (event.pointerId !== undefined) releaseGameKey(code, event.pointerId);
    button.classList.remove('is-pressed');
  };
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('lostpointercapture', release);
  button.addEventListener('click', event => {
    if (event.detail !== 0) return;
    const keyboardPointer = 'keyboard-' + code;
    pressGameKey(code, keyboardPointer);
    setTimeout(() => releaseGameKey(code, keyboardPointer), 140);
  });
}
touchControls.querySelectorAll('[data-game-key]').forEach(bindTouchKey);
window.addEventListener('blur', releaseAllGameKeys);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAllGameKeys(); });

impactRange.addEventListener('input', () => { impactValue.value = impactRange.value + '%'; });
corruptButton.addEventListener('click', async () => {
  if (!corruptor.originalBuffer) return;
  errorBox.hidden = true;
  corruptButton.disabled = true;
  corruptButton.textContent = 'Working…';
  try {
    const chosen = document.querySelector('#corrupt-mode').value;
    const selectedGroups = [...document.querySelectorAll('.corrupt-targets input:checked')].map(input => input.value);
    if (!selectedGroups.length) throw new Error('Choose at least one corruption target.');
    const modeNames = { random: 'Random bytes', shift: 'Bit shift', reverse: 'Reverse chunks', bitflip: 'Bit flip', invert: 'Invert', xor: 'XOR noise', nudge: 'Nudge', burst: 'Byte burst', spray: 'Static spray', echo: 'Echo', stutter: 'Stutter', shuffle: 'Shuffle blocks', smear: 'Smear', drift: 'Drift', ripple: 'Ripple', bleed: 'Bleed' };
    const modePool = Object.keys(modeNames);
    const mode = chosen === 'surprise' ? modePool[Math.floor(Math.random() * modePool.length)] : chosen;
    const corruptedBytes = await corruptor.corrupt(Number(impactRange.value), mode, selectedGroups);
    await playBytes(corruptedBytes);
    isCorrupted = true;
    postFilename.textContent = currentFileName.replace(/\.swf$/i, '-corrupted.swf');
    postPanel.hidden = false;
    postStatus.textContent = '';
    if (chosen === 'chaos') {
      modeResult.textContent = 'Chaos · ' + corruptor.lastImpact + '%';
      modeResult.title = 'Mixed: ' + corruptor.lastModes.join(' + ');
    } else {
      modeResult.textContent = (chosen === 'surprise' ? 'Random → ' : '') + modeNames[mode];
      modeResult.title = '';
    }
    if (corruptor.lastFrameRate) {
      modeResult.textContent += ` · ${corruptor.lastFrameRate.from}→${corruptor.lastFrameRate.to} fps`;
      modeResult.title = 'Frame rate changed';
    }
  } catch (error) {
    showError(error?.message || 'The game could not be corrupted.');
  } finally {
    corruptButton.disabled = false;
    corruptButton.textContent = 'Corrupt game';
  }
});
postButton.addEventListener('click', async () => {
  if (!isCorrupted || !corruptor.corruptedBuffer) return;
  if (!window.websim?.upload || !window.websim?.postComment) {
    postStatus.textContent = 'Posting is unavailable right now.';
    return;
  }
  postButton.disabled = true;
  postStatus.textContent = 'Uploading corrupted game…';
  try {
    const blob = await corruptor.getCorruptedBlob();
    const downloadName = currentFileName.replace(/\.swf$/i, '-corrupted.swf');
    const file = new File([blob], downloadName, { type: 'application/x-shockwave-flash' });
    const fileUrl = await window.websim.upload(file);
    const note = document.querySelector('#post-copy').value.trim() || 'Check out my corrupted game!';
    const project = await window.websim.getCurrentProject();
    if (!project?.id) throw new Error('Could not create a link to this project.');
    const shareUrl = new URL('https://websim.com/p/' + encodeURIComponent(project.id));
    shareUrl.searchParams.set('corruption', fileUrl);
    shareUrl.searchParams.set('name', downloadName);
    const result = await window.websim.postComment({
      content: note + '\n\n[' + downloadName + '](' + shareUrl.href + ')'
    });
    if (result?.error) throw new Error(result.error);
    document.querySelector('#post-copy').value = '';
    postStatus.textContent = 'Posted to comments.';
  } catch (error) {
    postStatus.textContent = error?.message || 'Could not post this corruption.';
  } finally {
    postButton.disabled = false;
  }
});

document.querySelector('#reset-button').addEventListener('click', async () => {
  if (!corruptor.originalBuffer) return;
  errorBox.hidden = true;
  impactRange.value = '25';
  impactValue.value = '25%';
  modeResult.textContent = '';
  isCorrupted = false;
  postPanel.hidden = true;
  postStatus.textContent = '';
  try { await playBytes(corruptor.getOriginalBuffer()); }
  catch (error) { showError(error?.message || 'The original game could not be restored.'); }
});
document.querySelector('#fullscreen-button').addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) await stage.requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    showError('Fullscreen is not available in this browser.');
  }
});
document.addEventListener('fullscreenchange', () => {
  const button = document.querySelector('#fullscreen-button');
  const active = Boolean(document.fullscreenElement);
  button.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
  button.querySelector('span').textContent = active ? 'Exit fullscreen' : 'Fullscreen';
});

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  // Any error returns the player to a clean, uncorrupted emulator state.
  void resetEmulator();
}

async function resetEmulator() {
  releaseAllGameKeys();
  impactRange.value = '25';
  impactValue.value = '25%';
  modeResult.textContent = '';
  isCorrupted = false;
  postPanel.hidden = true;
  postStatus.textContent = '';

  if (corruptor.originalBuffer && currentFileName) {
    try {
      await playBytes(corruptor.getOriginalBuffer());
      return;
    } catch {
      // If the original cannot be started either, clear the failed player below.
    }
  }

  activePlayer = null;
  mount.replaceChildren();
  mount.hidden = true;
  touchControls.hidden = true;
  gameBar.hidden = true;
  gameControls.hidden = true;
  filename.textContent = '';
  currentFileName = '';
  emptyState.hidden = false;
}
for (const eventName of ['dragenter', 'dragover']) {
  stage.addEventListener(eventName, event => { event.preventDefault(); stage.classList.add('dragging'); });
}
for (const eventName of ['dragleave', 'drop']) {
  stage.addEventListener(eventName, event => { event.preventDefault(); stage.classList.remove('dragging'); });
}
stage.addEventListener('drop', event => {
  const file = event.dataTransfer?.files?.[0];
  if (file) loadGame(file);
});
document.addEventListener('dragover', event => event.preventDefault());
document.addEventListener('drop', event => event.preventDefault());

// A shared comment link carries the uploaded SWF URL and loads it directly.
const sharedCorruption = new URLSearchParams(window.location.search).get('corruption');
if (sharedCorruption) {
  const sharedName = new URLSearchParams(window.location.search).get('name') || 'shared-corruption.swf';
  fetch(sharedCorruption)
    .then(response => {
      if (!response.ok) throw new Error('The shared corruption could not be downloaded.');
      return response.blob();
    })
    .then(blob => loadGame(new File([blob], sharedName, { type: 'application/x-shockwave-flash' })))
    .catch(error => showError(error?.message || 'The shared corruption could not be loaded.'));
}
