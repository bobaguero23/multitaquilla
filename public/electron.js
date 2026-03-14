const { app, BrowserWindow, ipcMain, safeStorage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const isDev = require('electron-is-dev');
const { autoUpdater } = require('electron-updater');

let mainWindow;

// ── Auto-Updater Configuration ──────────────────────────────────────
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.logger = require('electron').app ? console : null;

function sendToRenderer(channel, data) {
    if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send(channel, data);
    }
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1366,
        height: 768,
        fullscreen: true,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            enableRemoteModule: true,
        },
        icon: path.join(__dirname, 'icon.png'),
        title: 'Taquilla El Inmejorable',
    });

    // In production, load the locally bundled React app from dist/
    // In development, load from webpack-dev-server
    const startUrl = isDev
        ? 'http://localhost:8080'
        : `file://${path.join(__dirname, '../dist/index.html')}`;

    mainWindow.loadURL(startUrl);

    if (isDev) {
        mainWindow.webContents.openDevTools();
    }

    mainWindow.on('closed', () => (mainWindow = null));

    // Check for updates after the window is ready (production only)
    mainWindow.once('ready-to-show', () => {
        if (!isDev) {
            // Delay update check slightly to let the app fully load
            setTimeout(() => {
                autoUpdater.checkForUpdatesAndNotify();
            }, 3000);
        }
    });
}

app.on('ready', createWindow);

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('activate', () => {
    if (mainWindow === null) {
        createWindow();
    }
});

// ── Auto-Updater Events ─────────────────────────────────────────────

autoUpdater.on('checking-for-update', () => {
    console.log('[AutoUpdater] Checking for updates...');
    sendToRenderer('update_status', { status: 'checking' });
});

autoUpdater.on('update-available', (info) => {
    console.log('[AutoUpdater] Update available:', info.version);
    sendToRenderer('update_status', {
        status: 'available',
        version: info.version,
        releaseDate: info.releaseDate,
    });
});

autoUpdater.on('update-not-available', (info) => {
    console.log('[AutoUpdater] App is up to date:', info.version);
    sendToRenderer('update_status', { status: 'up-to-date', version: info.version });
});

autoUpdater.on('download-progress', (progress) => {
    console.log(`[AutoUpdater] Download progress: ${Math.round(progress.percent)}%`);
    sendToRenderer('update_status', {
        status: 'downloading',
        percent: Math.round(progress.percent),
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
    });
});

autoUpdater.on('update-downloaded', (info) => {
    console.log('[AutoUpdater] Update downloaded:', info.version);
    sendToRenderer('update_status', {
        status: 'downloaded',
        version: info.version,
    });
});

autoUpdater.on('error', (err) => {
    console.error('[AutoUpdater] Error:', err.message);
    sendToRenderer('update_status', {
        status: 'error',
        message: err.message,
    });
});

// Renderer can request to install the update now
ipcMain.on('restart_app', () => {
    autoUpdater.quitAndInstall(false, true);
});

// Renderer can request a manual update check
ipcMain.on('check_for_updates', () => {
    autoUpdater.checkForUpdatesAndNotify();
});

// ── MAC Address ─────────────────────────────────────────────────────

ipcMain.on('get-mac-address', (event) => {
    const os = require('os');
    const networkInterfaces = os.networkInterfaces();
    let mac = '';

    // Priority 1: non-internal IPv4
    for (const name of Object.keys(networkInterfaces)) {
        for (const net of networkInterfaces[name]) {
            if (net.family === 'IPv4' && !net.internal && net.mac && net.mac !== '00:00:00:00:00:00') {
                mac = net.mac;
                break;
            }
        }
        if (mac) break;
    }

    // Priority 2: any non-internal
    if (!mac) {
        for (const name of Object.keys(networkInterfaces)) {
            for (const net of networkInterfaces[name]) {
                if (!net.internal && net.mac && net.mac !== '00:00:00:00:00:00') {
                    mac = net.mac;
                    break;
                }
            }
            if (mac) break;
        }
    }

    // Priority 3: any MAC that is valid
    if (!mac) {
        for (const name of Object.keys(networkInterfaces)) {
            for (const net of networkInterfaces[name]) {
                if (net.mac && net.mac !== '00:00:00:00:00:00') {
                    mac = net.mac;
                    break;
                }
            }
            if (mac) break;
        }
    }

    event.reply('get-mac-address-reply', mac || '00:00:00:00:00:00');
});

// ── Secure Credentials Storage ──────────────────────────────────────

const credentialsPath = path.join(app.getPath('userData'), 'credentials.enc');

ipcMain.handle('secure-set-credentials', async (event, { username, password }) => {
    try {
        if (safeStorage.isEncryptionAvailable()) {
            const data = JSON.stringify({ username, password });
            const encrypted = safeStorage.encryptString(data);
            await fs.promises.writeFile(credentialsPath, encrypted);
            return { success: true };
        } else {
            console.error("Encryption not available");
            return { success: false, error: "Encryption not available" };
        }
    } catch (e) {
        console.error("Error saving credentials", e);
        return { success: false, error: e.message };
    }
});

ipcMain.handle('secure-get-credentials', async () => {
    try {
        if (!fs.existsSync(credentialsPath)) return null;

        const encrypted = await fs.promises.readFile(credentialsPath);
        if (safeStorage.isEncryptionAvailable()) {
            const decrypted = safeStorage.decryptString(encrypted);
            return JSON.parse(decrypted);
        }
        return null;
    } catch (e) {
        console.error("Error reading credentials", e);
        return null;
    }
});

ipcMain.handle('secure-delete-credentials', async () => {
    try {
        if (fs.existsSync(credentialsPath)) {
            await fs.promises.unlink(credentialsPath);
        }
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});
