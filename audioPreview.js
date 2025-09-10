(() => {
    const SELECTORS = {
        container: "#applayout-scroll-container",
        table: "#applayout-scroll-container table",
        theadRow: "#applayout-scroll-container table thead tr",
        tbody: "#applayout-scroll-container table tbody",
        row: "#applayout-scroll-container table tbody tr",
        originalThContent: "thead > tr > th > *",
        originalTbodyContent: "tbody > tr > a > *",
    };

    let userPrefs = {};
    let isProcessing = false;
    let currentTable = null;
    let lastPrefsState = null;
    let isExtensionValid = true;
    let cachedMessages = {};
    let styleInjected = false;
    let initialStylesApplied = false;

    function cacheMessages() {
        try {
            if (!chrome.i18n) {
                isExtensionValid = false;
                return;
            }
            
            cachedMessages = {
                status_column_header: chrome.i18n.getMessage('status_column_header') || 'Status',
                preview_column_header: chrome.i18n.getMessage('preview_column_header') || 'Preview',
                play_button_label: chrome.i18n.getMessage('play_button_label') || 'Play',
                pause_button_label: chrome.i18n.getMessage('pause_button_label') || 'Pause',
                download_button_label: chrome.i18n.getMessage('download_button_label') || 'Download',
                download_image_alt: chrome.i18n.getMessage('download_image_alt') || 'Download',
                player_disabled_reason: chrome.i18n.getMessage('player_disabled_reason') || 'Audio player disabled',
                audio_unavailable_reason: chrome.i18n.getMessage('audio_unavailable_reason') || 'Audio unavailable',
                preview_load_fail_message: chrome.i18n.getMessage('preview_load_fail_message') || 'Failed to load preview'
            };
        } catch (error) {
            isExtensionValid = false;
        }
    }

    function getMessage(key) {
        return cachedMessages[key] || key;
    }

    function injectInitialHidingStyles() {
        if (initialStylesApplied) return;
        
        let style = document.getElementById("rbx-enhancer-initial-styles");
        if (!style) {
            style = document.createElement("style");
            style.id = "rbx-enhancer-initial-styles";
            document.head.appendChild(style);
        }
        
        style.textContent = `
            ${SELECTORS.originalThContent} { display: none !important; }
            ${SELECTORS.originalTbodyContent} { display: none !important; }
            ${SELECTORS.theadRow} > th:not(.rbx-enh-header) {
                padding: 0 !important; 
                border: none !important; 
                width: 0px !important; 
                visibility: hidden !important;
            }
        `;
        
        initialStylesApplied = true;
    }

    function injectStyles() {
        if (styleInjected && !hasPrefsChanged()) return;
        
        let style = document.getElementById("rbx-enhancer-styles");
        if (!style) {
            style = document.createElement("style");
            style.id = "rbx-enhancer-styles";
            document.head.appendChild(style);
        }
        
        let cssContent = `
            ${SELECTORS.originalThContent} { display: none !important; }
            ${SELECTORS.theadRow} > th:not(.rbx-enh-header) {
                 padding: 0 !important; border: none !important; width: 0px !important; 
            }
            ${SELECTORS.originalTbodyContent} { display: none !important; }

            .rbx-enh-header, .rbx-enh-cell {
                display: table-cell !important;
                vertical-align: middle;
            }`;

        if (userPrefs.statusEnabled || userPrefs.previewColEnabled) {
            cssContent += `.rbx-enh-header, .rbx-enh-cell { border-bottom: 1px solid rgb(215, 215, 215); }`;
        }

        if (userPrefs.statusEnabled) {
            cssContent += `
                .rbx-enh-header { padding: 16px; font-weight: bold; }
                .rbx-enh-cell { padding: 8px 16px; }
                .rbx-enh-status-cell { width: 150px; text-align: center; }`;
        }
        
        if (userPrefs.imageEnabled) {
            cssContent += `.rbx-enh-thumbnail { width: 120px; height: 120px; object-fit: cover; border-radius: 8px; display: block; margin: auto; }`;
        }

        if (userPrefs.previewColEnabled) {
             cssContent += `.rbx-enh-preview-cell { width: 100%; }`;
        }

        if (userPrefs.audioEnabled) {
            cssContent += `
                .audio-container { display:flex; align-items:center; background:#25272C; border-radius:8px; padding:0 16px; height:60px; margin-top: 30px;}
                .play-button { width:28px; height:28px; border:none; border-radius:50%; cursor:pointer; background:#A1A2A5; display:flex; align-items:center; justify-content:center; flex-shrink: 0; }
                .play-button:disabled { background: #555; cursor: not-allowed; }
                .play-button svg { width:20px; height:20px; fill:#25272C; }
                .audio-control-container { display:flex; align-items:center; flex-grow:1; margin:0 12px; min-width: 100px; }
                .timestamp { color: #fff; width:40px; text-align:center; font-size: 12px; }
                .slider-container { position:relative; flex-grow:1; height:4px; touch-action:none; cursor: pointer; }
                .slider-rail { position:absolute; width:100%; height:100%; background:#A9AAAD; border-radius:12px; }
                .slider-track { position:absolute; height:100%; width:0; background:#1446FF; border-radius:12px; }
                .slider-thumb { position:absolute; top:50%; left:0; transform:translate(-50%, -50%); width:16px; height:16px; background:#1446FF; border-radius:50%; pointer-events:none; }
                .audio-download-container { margin-left:12px; flex-shrink: 0; }
                .download-button { width: 24px; height: 24px; padding: 0; background:none; border:none; cursor:pointer; }
                .download-button img { width:100%; display:block; }`;
        }

        style.textContent = cssContent;
        styleInjected = true;
    }

    function removeAllEnhancements() {
        document.querySelectorAll('.rbx-enh-header').forEach(el => el.remove());
        document.querySelectorAll('.rbx-enh-cell').forEach(el => el.remove());
        
        const style = document.getElementById("rbx-enhancer-styles");
        if (style) style.remove();
        
        const initialStyle = document.getElementById("rbx-enhancer-initial-styles");
        if (initialStyle) initialStyle.remove();
        
        styleInjected = false;
        initialStylesApplied = false;
    }

    function updateHeaders() {
        const theadRow = document.querySelector(SELECTORS.theadRow);
        if (!theadRow) return;

        theadRow.querySelectorAll('.rbx-enh-header').forEach(h => h.remove());

        if (userPrefs.statusEnabled) {
            const statusHeader = document.createElement('th');
            statusHeader.className = 'rbx-enh-header rbx-enh-status-header';
            statusHeader.textContent = getMessage('status_column_header');
            statusHeader.scope = 'col';
            statusHeader.style.width = "10rem";
            
            theadRow.insertBefore(statusHeader, theadRow.firstChild);
        }
        
        if (userPrefs.previewColEnabled) {
            const previewHeader = document.createElement('th');
            previewHeader.className = 'rbx-enh-header rbx-enh-preview-header';
            previewHeader.textContent = getMessage('preview_column_header');
            previewHeader.scope = 'col';
            previewHeader.style.width = "100%";
            
            if (userPrefs.statusEnabled) {
                const statusHeader = theadRow.querySelector('.rbx-enh-status-header');
                if (statusHeader && statusHeader.nextSibling) {
                    theadRow.insertBefore(previewHeader, statusHeader.nextSibling);
                } else {
                    theadRow.appendChild(previewHeader);
                }
            } else {
                theadRow.insertBefore(previewHeader, theadRow.firstChild);
            }
        }
    }

    function hasPrefsChanged() {
        if (!lastPrefsState) return true;
        
        try {
            const currentState = {
                statusEnabled: userPrefs.statusEnabled,
                previewColEnabled: userPrefs.previewColEnabled,
                imageEnabled: userPrefs.imageEnabled,
                audioEnabled: userPrefs.audioEnabled
            };
            
            return JSON.stringify(currentState) !== JSON.stringify(lastPrefsState);
        } catch (error) {
            return true;
        }
    }

    function updateLastPrefsState() {
        try {
            lastPrefsState = {
                statusEnabled: userPrefs.statusEnabled,
                previewColEnabled: userPrefs.previewColEnabled,
                imageEnabled: userPrefs.imageEnabled,
                audioEnabled: userPrefs.audioEnabled
            };
        } catch (error) {
        }
    }

    async function processTable() {
        if (isProcessing || !isExtensionValid) return;
        
        const table = document.querySelector(SELECTORS.table);
        if (!table) return;
        
        isProcessing = true;

        try {
            if (!userPrefs.statusEnabled && !userPrefs.previewColEnabled) {
                removeAllEnhancements();
                isProcessing = false;
                currentTable = null;
                updateLastPrefsState();
                return;
            }

            const tableChanged = table !== currentTable;
            const prefsChanged = hasPrefsChanged();
            
            if (!tableChanged && !prefsChanged) {
                isProcessing = false;
                return;
            }

            currentTable = table;
            updateLastPrefsState();

            injectInitialHidingStyles();
            
            requestAnimationFrame(() => {
                injectStyles();
                updateHeaders();
                
                const rows = Array.from(document.querySelectorAll(SELECTORS.row));
                
                processBatchedRows(rows, prefsChanged);
            });

        } catch (error) {

        } finally {
            isProcessing = false;
        }
    }

    async function processBatchedRows(rows, forceUpdate = false, batchSize = 5) {
        for (let i = 0; i < rows.length; i += batchSize) {
            const batch = rows.slice(i, i + batchSize);
            
            const promises = batch.map(row => processRow(row, forceUpdate));
            await Promise.all(promises);
            
            if (i + batchSize < rows.length) {
                await new Promise(resolve => setTimeout(resolve, 1));
            }
        }
    }

    async function processRow(row, forceUpdate = false) {
        if (!isExtensionValid) return;
        
        const assetLink = row.querySelector("a[href*='/store/']");
        const match = assetLink?.href.match(/store\/(\d+)/);
        
        if (!match) return;
        
        const assetId = match[1];
        
        try {
            const promises = [];
            
            if (userPrefs.statusEnabled) {
                const existingStatusCell = row.querySelector('.rbx-enh-status-cell');
                if (!existingStatusCell || forceUpdate) {
                    if (existingStatusCell) existingStatusCell.remove();
                    promises.push(createStatusCell(row, assetId));
                }
            } else {
                const existingStatusCell = row.querySelector('.rbx-enh-status-cell');
                if (existingStatusCell) existingStatusCell.remove();
            }
            
            if (userPrefs.previewColEnabled) {
                const existingPreviewCell = row.querySelector('.rbx-enh-preview-cell');
                if (!existingPreviewCell || forceUpdate) {
                    if (existingPreviewCell) existingPreviewCell.remove();
                    promises.push(createPreviewCell(row, assetId));
                }
            } else {
                const existingPreviewCell = row.querySelector('.rbx-enh-preview-cell');
                if (existingPreviewCell) existingPreviewCell.remove();
            }
            
            await Promise.all(promises);
        } catch (error) {

        }
    }

    async function createStatusCell(row, assetId) {
        if (!isExtensionValid || row.querySelector('.rbx-enh-status-cell')) return;
        
        try {
            const [csrfRes, thumbRes] = await Promise.all([
                sendMessage({ action: "getCSRF" }),
                sendMessage({ action: "getThumbnails", assetIds: [assetId] }),
            ]);

            if (!csrfRes?.success || !thumbRes?.success || !isExtensionValid) return;

            const info = thumbRes.data[0] || { state: 'Error', imageUrl: null };
            
            if (row.querySelector('.rbx-enh-status-cell')) return;
            
            const statusCell = document.createElement('td');
            statusCell.className = 'rbx-enh-cell rbx-enh-status-cell';
            
            if (userPrefs.imageEnabled && info.imageUrl) {
                const imgStyle = (info.state === 'Blocked' || info.state === 'Error') ? 'style="filter: grayscale(1);"' : '';
                statusCell.innerHTML = `<img class="rbx-enh-thumbnail" src="${info.imageUrl}" alt="${info.state}" ${imgStyle} />`;
            } else {
                statusCell.textContent = info.state;
            }
            
            row.insertBefore(statusCell, row.firstChild);
        } catch (error) {

        }
    }

    async function createPreviewCell(row, assetId) {
        if (!isExtensionValid || row.querySelector('.rbx-enh-preview-cell')) return;
        
        try {
            const csrfRes = await sendMessage({ action: "getCSRF" });
            if (!csrfRes?.success || !isExtensionValid) return;

            if (row.querySelector('.rbx-enh-preview-cell')) return;

            const previewCell = document.createElement('td');
            previewCell.className = 'rbx-enh-cell rbx-enh-preview-cell';
            
            if (userPrefs.statusEnabled) {
                const statusCell = row.querySelector('.rbx-enh-status-cell');
                if (statusCell && statusCell.nextSibling) {
                    row.insertBefore(previewCell, statusCell.nextSibling);
                } else {
                    row.appendChild(previewCell);
                }
            } else {
                row.insertBefore(previewCell, row.firstChild);
            }
            
            if (userPrefs.audioEnabled) {
                const thumbRes = await sendMessage({ action: "getThumbnails", assetIds: [assetId] });
                if (!isExtensionValid) return;
                
                const info = thumbRes?.success ? thumbRes.data[0] : { state: 'Error' };
                
                if (info.state === 'Completed' || info.state === 'InReview') {
                    await createPlayer(previewCell, assetId, csrfRes.data);
                } else {
                    const reasonText = `${getMessage('audio_unavailable_reason')} (${info.state})`;
                    previewCell.innerHTML = `<div class="audio-container" style="color:#aaa;justify-content:center;">${reasonText}</div>`;
                }
            } else {
                const reasonText = getMessage('player_disabled_reason');
                previewCell.innerHTML = `<div class="audio-container" style="color:#aaa;justify-content:center;">${reasonText}</div>`;
            }
        } catch (error) {

        }
    }

    async function createPlayer(containerCell, assetId, csrfToken) {
        if (!isExtensionValid) return;
        
        try {
            const downloadIconUrl = chrome.runtime.getURL('assets/icons/download.svg');
            const playLabel = getMessage('play_button_label');
            const downloadLabel = getMessage('download_button_label');
            const downloadAlt = getMessage('download_image_alt');
            const pauseLabel = getMessage('pause_button_label');
            
            containerCell.innerHTML = `
                <div class="audio-container">
                    <button type="button" class="play-button" aria-label="${playLabel}" disabled><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"></path></svg></button>
                    <div class="audio-control-container">
                        <audio preload="metadata" style="display:none;"></audio>
                        <span class="timestamp">0:00</span>
                        <div class="slider-container">
                            <span class="slider-rail"></span><span class="slider-track"></span><span class="slider-thumb"></span>
                        </div>
                        <span class="timestamp">0:00</span>
                    </div>
                    <div class="audio-download-container">
                        <button type="button" class="download-button" aria-label="${downloadLabel}" disabled><img src="${downloadIconUrl}" alt="${downloadAlt}"/></button>
                    </div>
                </div>`;
            
            const audio = containerCell.querySelector('audio');
            const playBtn = containerCell.querySelector('.play-button');
            const downloadBtn = containerCell.querySelector('.download-button');
            const [timeCur, timeDur] = containerCell.querySelectorAll('.timestamp');
            const sliderContainer = containerCell.querySelector('.slider-container');
            const track = containerCell.querySelector('.slider-track');
            const thumb = containerCell.querySelector('.slider-thumb');
            let rafId;

            const updateSlider = () => {
                if (!isFinite(audio.duration)) return;
                const pct = audio.currentTime / audio.duration;
                track.style.width = `${pct * 100}%`;
                thumb.style.left = `${pct * 100}%`;
                timeCur.textContent = formatTime(audio.currentTime);
                if (!audio.paused) {
                    rafId = requestAnimationFrame(updateSlider);
                }
            };

            audio.addEventListener('loadedmetadata', () => { if (isFinite(audio.duration)) timeDur.textContent = formatTime(audio.duration); });
            audio.addEventListener('canplay', () => { playBtn.disabled = false; });
            audio.addEventListener('play', () => {
                playBtn.querySelector('path').setAttribute('d', 'M6 19h4V5H6v14zm8-14v14h4V5h-4z');
                playBtn.setAttribute('aria-label', pauseLabel);
                rafId = requestAnimationFrame(updateSlider);
            });
            audio.addEventListener('pause', () => {
                playBtn.querySelector('path').setAttribute('d', 'M8 5v14l11-7z');
                playBtn.setAttribute('aria-label', playLabel);
                cancelAnimationFrame(rafId);
            });
            audio.addEventListener('ended', () => { audio.currentTime = 0; audio.pause(); });
            playBtn.addEventListener('click', () => { audio.paused ? audio.play() : audio.pause(); });
            
            let isDragging = false;
            const handleDrag = (clientX) => {
                if (!isFinite(audio.duration)) return;
                const rect = sliderContainer.getBoundingClientRect();
                const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                audio.currentTime = pct * audio.duration;
                updateSlider();
            };
            sliderContainer.addEventListener('pointerdown', e => { isDragging = true; handleDrag(e.clientX); sliderContainer.setPointerCapture(e.pointerId); });
            sliderContainer.addEventListener('pointermove', e => { if (isDragging) handleDrag(e.clientX); });
            sliderContainer.addEventListener('pointerup', () => { isDragging = false; });
            sliderContainer.addEventListener('pointercancel', () => { isDragging = false; });

            const urlResponse = await sendMessage({ action: "getAssetUrl", assetId, csrfToken });
            if (!urlResponse || !urlResponse.success || !isExtensionValid) throw new Error(urlResponse?.error || 'Extension context invalid');
            
            const blob = await fetch(urlResponse.data).then(res => res.blob());
            const blobUrl = URL.createObjectURL(blob);
            audio.src = blobUrl;
            downloadBtn.disabled = false;
            downloadBtn.addEventListener('click', () => {
                const a = document.createElement('a'); a.href = blobUrl; a.download = `audio_${assetId}.ogg`; a.click();
            });
        } catch (e) {
            const failMessage = getMessage('preview_load_fail_message');
            containerCell.innerHTML = `<div class="audio-container" style="color:#ff8888;justify-content:center;">${failMessage}</div>`;
        }
    }

    function loadPreferences() {
        return new Promise(resolve => {
            try {
                if (!chrome.storage) {
                    isExtensionValid = false;
                    resolve();
                    return;
                }
                
                chrome.storage.sync.get({
                    imageEnabled: true,
                    statusEnabled: true,
                    audioEnabled: true,
                    previewColEnabled: true,
                }, prefs => {
                    if (chrome.runtime.lastError) {
                        isExtensionValid = false;
                    } else {
                        userPrefs = prefs;
                    }
                    resolve();
                });
            } catch (error) {
                isExtensionValid = false;
                resolve();
            }
        });
    }

    async function handleStorageChange() {
        if (isProcessing || !isExtensionValid) return;
        
        await loadPreferences();
        if (isExtensionValid) {
            await processTable();
        }
    }

    let debounceTimer;
    function debounce(func, delay) {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(func, delay);
    }

    async function initialize() {
        cacheMessages();
        if (!isExtensionValid) {
            return;
        }

        await loadPreferences();
        updateLastPrefsState();

        if (document.querySelector(SELECTORS.table)) {
            injectInitialHidingStyles();
        }

        try {
            chrome.storage.onChanged.addListener((changes, area) => {
                if (!isExtensionValid || area !== 'sync') return;
                
                const relevantKeys = ['imageEnabled', 'statusEnabled', 'audioEnabled', 'previewColEnabled'];
                const hasRelevantChanges = Object.keys(changes).some(key => relevantKeys.includes(key));
                
                if (hasRelevantChanges) {
                    debounce(handleStorageChange, 100);
                }
            });
        } catch (error) {
            isExtensionValid = false;
        }

        const observer = new MutationObserver((mutations) => {
            if (!isExtensionValid) return;
            
            let shouldProcess = false;
            for (const mutation of mutations) {
                if (mutation.type === 'childList') {
                    for (const node of mutation.addedNodes) {
                        if (node.nodeType === 1 && (
                            node.matches?.(SELECTORS.table) ||
                            node.querySelector?.(SELECTORS.table) ||
                            node.matches?.(SELECTORS.row) ||
                            node.querySelector?.(SELECTORS.row)
                        )) {
                            shouldProcess = true;
                            break;
                        }
                    }
                }
                if (shouldProcess) break;
            }
            
            if (shouldProcess) {
                if (document.querySelector(SELECTORS.table)) {
                    injectInitialHidingStyles();
                }
                
                debounce(() => {
                    if (!isProcessing && isExtensionValid) {
                        processTable();
                    }
                }, 200);
            }
        });
        
        observer.observe(document.body, { 
            childList: true, 
            subtree: true,
            attributes: false,
            characterData: false
        });
        
        if (document.querySelector(SELECTORS.table)) {
            processTable();
        }
    }

    async function sendMessage(message) {
        if (!isExtensionValid) {
            return { success: false, error: 'Extension context invalid' };
        }
        
        return new Promise(resolve => {
            try {
                chrome.runtime.sendMessage(message, response => {
                    if (chrome.runtime.lastError) {
                        if (chrome.runtime.lastError.message.includes('Extension context invalidated')) {
                            isExtensionValid = false;
                        }
                        return resolve({ success: false, error: chrome.runtime.lastError.message });
                    }
                    resolve(response);
                });
            } catch (error) {
                isExtensionValid = false;
                resolve({ success: false, error: error.message });
            }
        });
    }

    function formatTime(sec) {
        if (!isFinite(sec) || sec < 0) return "0:00";
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60).toString().padStart(2, "0");
        return `${m}:${s}`;
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize);
    } else {
        initialize();
    }
})();