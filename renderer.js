const { ipcRenderer } = require('electron');

const playButton = document.getElementById('play-button');
const chatOutput = document.getElementById('chat-output');
const logOutput = document.getElementById('log-output');
const statusDot = document.getElementById('server-status-dot');
const statusText = document.getElementById('server-status-text');

let currentPlayers = 0;
let maxPlayers = 20;

// --- AMBIENT PARTICLES ---
const particlesContainer = document.getElementById('particles-container');
function spawnParticle() {
    if (!particlesContainer) return;
    const particle = document.createElement('div');
    particle.className = 'particle';
    particle.style.left = Math.random() * 100 + 'vw';
    particle.style.setProperty('--duration', (Math.random() * 3 + 4) + 's');
    particlesContainer.appendChild(particle);
    setTimeout(() => particle.remove(), 7000);
}
setInterval(spawnParticle, 300);

// --- MODS LIST MODAL LOGIC ---
const modsModal = document.getElementById('mods-modal');
const modsListContainer = document.getElementById('mods-list-container');

document.getElementById('open-mods-btn').addEventListener('click', async () => {
    modsModal.style.display = 'flex';
    modsListContainer.innerHTML = '<div style="color: #ccc; text-align: center;">Scanning local files...</div>';
    
    const mods = await ipcRenderer.invoke('get-installed-mods');
    
    if (mods.length === 0) {
        modsListContainer.innerHTML = '<div style="color: #ff5555; text-align: center;">No mods found. Boot the launcher to download the pack!</div>';
        return;
    }
    
    modsListContainer.innerHTML = mods.map(m => `
        <div class="mod-entry">
            <span class="mod-name">${m.name}</span>
            <span class="mod-version">v${m.version}</span>
        </div>
    `).join('');
});

document.getElementById('close-mods-btn').addEventListener('click', () => {
    modsModal.style.display = 'none';
});

// --- SETTINGS MODAL LOGIC ---
const settingsModal = document.getElementById('settings-modal');
const minRamInput = document.getElementById('input-min-ram');
const maxRamInput = document.getElementById('input-max-ram');
const extraArgsInput = document.getElementById('input-extra-args');

let rawSettings = localStorage.getItem('tj-jvm-settings');
let jvmSettings = { minRam: '2G', maxRam: '6G', extraArgs: '' };

if (rawSettings) {
    try {
        jvmSettings = JSON.parse(rawSettings);
    } catch (e) {
        console.error("Failed to parse settings");
    }
}

minRamInput.value = jvmSettings.minRam;
maxRamInput.value = jvmSettings.maxRam;
extraArgsInput.value = jvmSettings.extraArgs;

document.getElementById('open-settings-btn').addEventListener('click', () => {
    settingsModal.style.display = 'flex';
});

document.getElementById('close-settings-btn').addEventListener('click', () => {
    settingsModal.style.display = 'none';
});

document.getElementById('save-settings-btn').addEventListener('click', () => {
    jvmSettings = {
        minRam: minRamInput.value,
        maxRam: maxRamInput.value,
        extraArgs: extraArgsInput.value
    };
    localStorage.setItem('tj-jvm-settings', JSON.stringify(jvmSettings));
    settingsModal.style.display = 'none';
    logToConsole('JVM Settings saved securely.', '#55ff55');
});

// --- LAUNCH LOGIC ---
playButton.addEventListener('click', () => {
    playButton.disabled = true;
    playButton.innerText = 'LAUNCHING...';
    
    // Trigger the portal animation
    const portal = document.getElementById('portal-overlay');
    if (portal) portal.classList.add('active');
    
    logToConsole('Initiating connection sequence...', '#55ccff');
    ipcRenderer.send('launch-game', jvmSettings);
});

ipcRenderer.on('log', (event, message, color) => {
    const finalColor = color ? color : '#ffd700';
    logToConsole(message, finalColor);
});

// --- LIVE CHAT WIDGET LOGIC ---
function pushChat(data) {
    const time = new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
    let formattedMsg = '';

    if (data.type === 'chat') {
        formattedMsg = `
            <div class="chat-line">
                <span class="chat-time">[${time}]</span>
                <span style="color: #55ccff">&lt;${data.player}&gt;</span> ${parseMC(data.text)}
            </div>`;
    } else if (data.type === 'event') {
        const finalColor = data.color ? data.color : '#ffd700';
        formattedMsg = `
            <div class="chat-line">
                <span class="chat-time">[${time}]</span>
                <span class="chat-event" style="color:${finalColor}">[!] ${data.text}</span>
            </div>`;
        
        if (data.action === 'add') {
            currentPlayers++;
            updateUIStatus(true);
        } else if (data.action === 'remove' && currentPlayers > 0) {
            currentPlayers--;
            updateUIStatus(true);
        }
    }

    if (formattedMsg) {
        chatOutput.insertAdjacentHTML('beforeend', formattedMsg);
        chatOutput.scrollTop = chatOutput.scrollHeight;
    }
}

function initWS() {
    logToConsole('Connecting to live chat relay...', '#aaaaaa');
    const ws = new WebSocket('wss://chat.mods.tj');
    
    ws.onmessage = (e) => pushChat(JSON.parse(e.data));
    
    ws.onopen = () => logToConsole('Chat relay connected.', '#55ff55');
    ws.onerror = (e) => console.error("WebSocket Connection Error:", e);
    ws.onclose = (e) => {
        logToConsole(`Chat relay disconnected (Code: ${e.code}). Retrying in 5s...`, '#ff5555');
        setTimeout(initWS, 5000);
    };
}

// --- SERVER STATUS WIDGET LOGIC ---
function updateUIStatus(isOnline) {
    if (isOnline) {
        statusDot.style.backgroundColor = '#55ccff';
        statusDot.style.boxShadow = '0 0 10px rgba(85,204,255,0.8)';
        statusText.innerText = `ONLINE - ${currentPlayers}/${maxPlayers}`;
    } else {
        statusDot.style.backgroundColor = '#ff5555';
        statusDot.style.boxShadow = 'none';
        statusText.innerText = "OFFLINE";
    }
}

async function updateServerStatus() {
    try {
        const res = await fetch(`https://api.mcstatus.io/v2/status/java/mods.tj:25012`);
        const data = await res.json();
        
        if (data.online) {
            currentPlayers = data.players.online;
            maxPlayers = data.players.max;
            updateUIStatus(true);
        } else {
            updateUIStatus(false);
        }
    } catch (e) {
        statusDot.style.backgroundColor = '#ff5555';
        statusText.innerText = "UNREACHABLE";
    }
}

function logToConsole(msg, color) {
    const time = new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
    
    const isDebug = msg.startsWith('[DEBUG]');
    const cleanMsg = isDebug ? msg.replace('[DEBUG] ', '') : msg;
    
    let finalColor = color;
    if (!finalColor) {
        finalColor = isDebug ? '#777777' : '#ffd700';
    }

    const formattedMsg = `
        <div class="chat-line">
            <span class="chat-time">[${time}]</span>
            <span class="chat-event" style="color: ${finalColor}">${cleanMsg}</span>
        </div>`;
    
    logOutput.insertAdjacentHTML('beforeend', formattedMsg);
    logOutput.scrollTop = logOutput.scrollHeight;
}

function parseMC(text) {
    return text.replace(/§[0-9a-fk-or]/gi, ''); 
}

updateServerStatus();
setInterval(updateServerStatus, 60000);
initWS();