const { app, BrowserWindow, ipcMain } = require('electron');
const { Client } = require('minecraft-launcher-core');
const { Auth } = require('msmc'); 
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const AdmZip = require('adm-zip');

const launcher = new Client();
let mainWindow;
let mcAuth = null; 

const UPDATE_SERVER = "https://mods.tj/launcher"; 

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1000, 
        height: 750,
        resizable: true, 
        autoHideMenuBar: true,
        webPreferences: { 
            nodeIntegration: true, 
            contextIsolation: false 
        }
    });
    mainWindow.loadFile('index.html');

    mainWindow.webContents.on('did-finish-load', async () => {
        try {
            mainWindow.webContents.send('log', 'Awaiting Microsoft Authentication...', '#ffd700');
            const authManager = new Auth("select_account");
            const xboxManager = await authManager.launch("electron");
            const mcToken = await xboxManager.getMinecraft();
            mcAuth = mcToken.mclc(); 
            mainWindow.webContents.send('log', `Logged in as: ${mcAuth.name}`, '#55ff55');
        } catch (err) {
            mainWindow.webContents.send('log', `Auth Error: ${err.message}`, '#ff5555');
        }
    });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => { 
    if (process.platform !== 'darwin') {
        app.quit(); 
    }
});

async function checkAndDownloadMods(gameDir, event) {
    const modsDir = path.join(gameDir, 'mods');
    const localManifestFile = path.join(gameDir, 'pack-manifest.json');
    
    event.sender.send('log', 'Checking for mod pack updates...', '#aaaaaa');

    try {
        const responseData = await axios.get(`${UPDATE_SERVER}/manifest.json`);
        const remoteManifest = responseData.data;
        
        let localManifest = { version: "0.0.0" };
        if (fs.existsSync(localManifestFile)) {
            localManifest = JSON.parse(fs.readFileSync(localManifestFile, 'utf8'));
        }

        if (remoteManifest.version !== localManifest.version) {
            event.sender.send('log', `Downloading update: v${remoteManifest.version}...`, '#ff55ff');
            
            const zipPath = path.join(gameDir, 'temp-mods.zip');
            const zipResponse = await axios({
                url: `${UPDATE_SERVER}/mods.zip`, 
                method: 'GET', 
                responseType: 'arraybuffer'
            });
            fs.writeFileSync(zipPath, zipResponse.data);

            event.sender.send('log', 'Extracting mod pack files...', '#aaaaaa');
            if (fs.existsSync(modsDir)) {
                fs.rmSync(modsDir, { recursive: true, force: true });
            }
            
            const zip = new AdmZip(zipPath);
            zip.extractAllTo(gameDir, true);
            fs.unlinkSync(zipPath);

            fs.writeFileSync(localManifestFile, JSON.stringify(remoteManifest));
            event.sender.send('log', 'Mods installed successfully.', '#55ff55');
            return remoteManifest;
        } else {
            event.sender.send('log', 'Mods are up to date.', '#55ff55');
            return localManifest;
        }
    } catch (err) {
        event.sender.send('log', `Update check failed. Proceeding with local files.`, '#ff5555');
        if (fs.existsSync(localManifestFile)) {
            return JSON.parse(fs.readFileSync(localManifestFile, 'utf8'));
        }
        throw new Error("No local manifest found to launch offline.");
    }
}

ipcMain.handle('get-installed-mods', async () => {
    const modsDir = path.join(app.getPath('userData'), '.tj-modded', 'mods');
    if (!fs.existsSync(modsDir)) {
        return [];
    }
    
    const files = fs.readdirSync(modsDir).filter(f => f.endsWith('.jar'));
    const modsList = [];
    
    for (const file of files) {
        try {
            const zip = new AdmZip(path.join(modsDir, file));
            const fabricJson = zip.readAsText('fabric.mod.json');
            if (fabricJson) {
                const parsed = JSON.parse(fabricJson);
                modsList.push({ name: parsed.name || file, version: parsed.version || 'Unknown' });
            } else {
                modsList.push({ name: file.replace('.jar', ''), version: 'Unknown' });
            }
        } catch (err) {
            modsList.push({ name: file.replace('.jar', ''), version: 'Unknown' });
        }
    }
    return modsList.sort((a, b) => a.name.localeCompare(b.name));
});

ipcMain.on('launch-game', async (event, jvmArgs) => {
    if (!mcAuth) {
        event.sender.send('log', 'Cannot launch: Microsoft Authentication failed. Please restart the app.', '#ff5555');
        mainWindow.webContents.executeJavaScript(`document.getElementById('play-button').disabled = false; document.getElementById('play-button').innerText = 'RETRY';`);
        return;
    }

    try {
        const gameDir = path.join(app.getPath('userData'), '.tj-modded');
        if (!fs.existsSync(gameDir)) {
            fs.mkdirSync(gameDir, { recursive: true });
        }

        const manifest = await checkAndDownloadMods(gameDir, event);

        let opts = {
            clientPackage: null,
            authorization: mcAuth,
            root: gameDir,
            version: { 
                number: manifest.minecraft, 
                type: "release", 
                custom: manifest.loader 
            },
            memory: { 
                max: jvmArgs.maxRam || "6G", 
                min: jvmArgs.minRam || "2G" 
            }
        };

        if (jvmArgs.extraArgs && jvmArgs.extraArgs.trim() !== "") {
            opts.customArgs = jvmArgs.extraArgs.split(" ");
        }

        event.sender.send('log', 'Starting Minecraft JVM...', '#55ccff');
        
        launcher.on('debug', (e) => event.sender.send('log', `[DEBUG] ${e}`, '#777777')); 
        launcher.on('data', (e) => event.sender.send('log', `[MC] ${e}`, '#aaaaaa')); 
        
        launcher.launch(opts);

        launcher.on('close', (e) => {
            event.sender.send('log', `Game closed with code ${e}`, '#ff5555');
            mainWindow.webContents.executeJavaScript(`
                document.getElementById('play-button').disabled = false;
                document.getElementById('play-button').innerText = 'LET\\'S PLAY!';
                if (document.getElementById('portal-overlay')) {
                    document.getElementById('portal-overlay').classList.remove('active');
                }
            `);
        });
        
    } catch (error) {
        event.sender.send('log', `ERROR: ${error.message}`, '#ff5555');
        mainWindow.webContents.executeJavaScript(`
            document.getElementById('play-button').disabled = false;
            document.getElementById('play-button').innerText = 'RETRY';
            if (document.getElementById('portal-overlay')) {
                document.getElementById('portal-overlay').classList.remove('active');
            }
        `);
    }
});