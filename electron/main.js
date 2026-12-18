'use strict';

const path = require('path');
const http = require('http');
const { app, BrowserWindow, shell, dialog } = require('electron');

const REMOTE_URL = process.env.GALLORY_SERVER_URL || '';
const LOCAL_PORT = Number(process.env.PORT || 3000);
const LOCAL_URL = `http://localhost:${LOCAL_PORT}`;

let mainWindow = null;
let embeddedServer = null;

function isServerReachable(url) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/api/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

async function ensureBackend() {
  if (REMOTE_URL) return REMOTE_URL;
  if (await isServerReachable(LOCAL_URL)) return LOCAL_URL;

  try {
    const { startServer } = require(path.join(__dirname, '..', 'server.js'));
    embeddedServer = await startServer();
    return LOCAL_URL;
  } catch (err) {
    dialog.showErrorBox(
      'Database Connection Error',
      `Could not start the Gallory Naic backend.\n\nMake sure MySQL (XAMPP / port ${process.env.DB_PORT || 3307}) is running, or set GALLORY_SERVER_URL.\n\nDetails: ${err.message}`
    );
    app.quit();
    return null;
  }
}

function createWindow(startUrl) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'Gallory Naic',
    icon: path.join(__dirname, '..', 'public', 'images', 'icon-512.png'),
    backgroundColor: '#120F0D',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadURL(startUrl);

  // Open external links (OpenStreetMap, mailto) in the OS default browser/app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(startUrl)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  const targetUrl = await ensureBackend();
  if (targetUrl) createWindow(targetUrl);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && targetUrl) {
      createWindow(targetUrl);
    }
  });
});

app.on('window-all-closed', () => {
  if (embeddedServer) {
    embeddedServer.close();
    embeddedServer = null;
  }
  if (process.platform !== 'darwin') app.quit();
});
