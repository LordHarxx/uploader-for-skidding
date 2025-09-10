const DB_NAME = 'AudioHistoryDB';
export const STORE_NAME = 'generation_history';
const STATUS_STORE_NAME = 'asset_status';
const DB_VERSION = 4;

export function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      const transaction = event.target.transaction;
      
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('originalName', 'originalName', { unique: false });
        store.createIndex('ownerUserId', 'ownerUserId', { unique: false });
      }
      
      if (!db.objectStoreNames.contains(STATUS_STORE_NAME)) {
        const statusStore = db.createObjectStore(STATUS_STORE_NAME, { keyPath: 'assetId' });
        statusStore.createIndex('userId', 'userId', { unique: false });
        statusStore.createIndex('lastChecked', 'lastChecked', { unique: false });
        statusStore.createIndex('creatorId', 'creatorId', { unique: false });
      }
      
      if (event.oldVersion < 4) {
        if (db.objectStoreNames.contains(STATUS_STORE_NAME)) {
          const statusStore = transaction.objectStore(STATUS_STORE_NAME);
          if (!statusStore.indexNames.contains('creatorId')) {
            statusStore.createIndex('creatorId', 'creatorId', { unique: false });
          }
        }
      }
    };

    request.onsuccess = (event) => resolve(event.target.result);
    request.onerror = (event) => reject(event.target.error);
  });
}

export async function saveGenerationToHistory(originalFileName, variationsWithIds, ownerUserId) {
  try {
    const db = await openDB();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);

    const variationsToStore = variationsWithIds.map(item => ({
      name: item.file.name,
      size: item.file.size,
      type: item.file.type,
      blob: item.file, 
      assetId: item.assetId,
      status: 'pending'
    }));

    const historyEntry = {
      timestamp: new Date().toISOString(),
      originalName: originalFileName,
      variations: variationsToStore,
      ownerUserId: ownerUserId
    };

    return new Promise((resolve, reject) => {
      const request = store.add(historyEntry);
      request.onsuccess = () => resolve();
      request.onerror = (event) => reject(event.target.error);
    });
  } catch (error) {
    throw error;
  }
}

export async function loadGenerationHistory() {
  try {
    const db = await openDB();
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    
    return new Promise((resolve, reject) => {
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result.reverse());
      request.onerror = (event) => reject(event.target.error);
    });
  } catch (error) {
    return [];
  }
}

export async function clearHistory() {
  try {
    const db = await openDB();
    const transaction = db.transaction([STORE_NAME, STATUS_STORE_NAME], 'readwrite');
    
    const historyStore = transaction.objectStore(STORE_NAME);
    const statusStore = transaction.objectStore(STATUS_STORE_NAME);
    
    return Promise.all([
      new Promise((resolve, reject) => {
        const request = historyStore.clear();
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      }),
      new Promise((resolve, reject) => {
        const request = statusStore.clear();
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      })
    ]);
  } catch (error) {
    throw error;
  }
}

/**
 * Saves the status of an asset including creator information
 * @param {string} assetId - Asset ID
 * @param {string} status - Asset status (Approved, Rejected, Reviewing, etc.)
 * @param {string} userId - Current user ID (the one reviewing)
 * @param {string} creatorId - Asset creator ID
 */
export async function saveAssetStatus(assetId, status, userId = null, creatorId = null) {
  try {
    const db = await openDB();
    const transaction = db.transaction(STATUS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STATUS_STORE_NAME);

    const existingRecord = await new Promise((resolve, reject) => {
      const request = store.get(assetId.toString());
      request.onsuccess = () => resolve(request.result);
      request.onerror = (event) => reject(event.target.error);
    });

    const statusEntry = {
      assetId: assetId.toString(),
      status: status,
      userId: userId,
      creatorId: creatorId || (existingRecord ? existingRecord.creatorId : null),
      lastChecked: new Date().toISOString(),
      isPersistent: creatorId && userId && creatorId === userId
    };

    return new Promise((resolve, reject) => {
      const request = store.put(statusEntry);
      request.onsuccess = () => resolve();
      request.onerror = (event) => reject(event.target.error);
    });
  } catch (error) {
    throw error;
  }
}

/**
 * Loads the status of an asset, considering if the user is the creator
 * @param {string} assetId - Asset ID
 * @param {string} userId - Current user ID
 */
export async function loadAssetStatus(assetId, userId = null) {
  try {
    const db = await openDB();
    const transaction = db.transaction(STATUS_STORE_NAME, 'readonly');
    const store = transaction.objectStore(STATUS_STORE_NAME);

    return new Promise((resolve, reject) => {
      const request = store.get(assetId.toString());
      request.onsuccess = () => {
        const result = request.result;
        
        if (!result) {
          resolve(null);
          return;
        }

        if (result.isPersistent && result.creatorId === userId) {
          resolve(result);
          return;
        }

        if (!result.isPersistent && result.userId === userId) {
          resolve(result);
          return;
        }

        if (result.creatorId === userId) {
          resolve(result);
          return;
        }

        resolve(null);
      };
      request.onerror = (event) => reject(event.target.error);
    });
  } catch (error) {
    return null;
  }
}

/**
 * Removes the status of an asset (only if the user has permission)
 * @param {string} assetId - Asset ID
 * @param {string} userId - Current user ID
 */
export async function clearAssetStatus(assetId, userId = null) {
  try {
    const db = await openDB();
    const transaction = db.transaction(STATUS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STATUS_STORE_NAME);

    const existingRecord = await new Promise((resolve, reject) => {
      const request = store.get(assetId.toString());
      request.onsuccess = () => resolve(request.result);
      request.onerror = (event) => reject(event.target.error);
    });

    if (!existingRecord) {
      return;
    }

    if (existingRecord.creatorId === userId || existingRecord.userId === userId) {
      return new Promise((resolve, reject) => {
        const request = store.delete(assetId.toString());
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      });
    }
  } catch (error) {

  }
}

/**
 * Updates the status of multiple assets at once (optimization)
 * @param {Array} statusUpdates - Array of objects {assetId, status, userId, creatorId}
 */
export async function batchUpdateAssetStatus(statusUpdates) {
  try {
    const db = await openDB();
    const transaction = db.transaction(STATUS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STATUS_STORE_NAME);

    const promises = statusUpdates.map(update => {
      return new Promise((resolve, reject) => {
        const statusEntry = {
          assetId: update.assetId.toString(),
          status: update.status,
          userId: update.userId,
          creatorId: update.creatorId,
          lastChecked: new Date().toISOString(),
          isPersistent: update.creatorId && update.userId && update.creatorId === update.userId
        };

        const request = store.put(statusEntry);
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
      });
    });

    await Promise.all(promises);
  } catch (error) {
    throw error;
  }
}

/**
 * Gets all assets created by a specific user
 * @param {string} creatorId - Creator ID
 */
export async function getAssetsByCreator(creatorId) {
  try {
    const db = await openDB();
    const transaction = db.transaction(STATUS_STORE_NAME, 'readonly');
    const store = transaction.objectStore(STATUS_STORE_NAME);
    const index = store.index('creatorId');

    return new Promise((resolve, reject) => {
      const request = index.getAll(creatorId);
      request.onsuccess = () => resolve(request.result);
      request.onerror = (event) => reject(event.target.error);
    });
  } catch (error) {
    return [];
  }
}