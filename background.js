import { saveGenerationToHistory, saveAssetStatus, clearAssetStatus, batchUpdateAssetStatus, getAssetsByCreator } from './db.js';
import * as robloxApi from './robloxApi.js';

let statusCheckInterval = null;
let isCheckingStatus = false;
let lastUserId = null;

chrome.webNavigation.onHistoryStateUpdated.addListener(
  details => {
    if (details.frameId === 0 && (details.url.includes("activeTab=Audio") || details.url.endsWith("/creations"))) {
      chrome.storage.sync.get({ injectorEnabled: true }, ({ injectorEnabled }) => {
        if (!injectorEnabled) return;
        chrome.scripting.executeScript({
          target: { tabId: details.tabId },
          files: [ "row-display-fixer.js" ]
        });
      });
    }
  },
  { url: [{ hostSuffix: "create.roblox.com", pathPrefix: "/dashboard/creations" }] }
);

async function startStatusMonitoring() {
  if (statusCheckInterval) {
    clearInterval(statusCheckInterval);
  }

  const currentUser = await robloxApi.getAuthenticatedUser();
  if (!currentUser) {
    return;
  }

  const currentUserId = currentUser.id.toString();
  
  if (lastUserId && lastUserId !== currentUserId) {
    stopStatusMonitoring();
  }
  
  lastUserId = currentUserId;

  statusCheckInterval = setInterval(async () => {
    await checkAndUpdateAssetStatuses(currentUserId);
  }, 120000);

  setTimeout(() => checkAndUpdateAssetStatuses(currentUserId), 5000);
}

function stopStatusMonitoring() {
  if (statusCheckInterval) {
    clearInterval(statusCheckInterval);
    statusCheckInterval = null;
  }
  isCheckingStatus = false;
}

async function checkAndUpdateAssetStatuses(userId) {
  if (isCheckingStatus) return;
  
  try {
    isCheckingStatus = true;
    const userAssets = await getAssetsByCreator(userId);
    
    if (userAssets.length === 0) {
      return;
    }

    const assetsToCheck = userAssets.filter(asset => {
      const status = asset.status;
      return status !== 'Approved' && status !== 'Rejected' && status !== 'Blocked';
    });

    if (assetsToCheck.length === 0) {
      return;
    }

    const assetIds = assetsToCheck.map(asset => asset.assetId);
    
    let statusUpdates = [];
    
    try {
      const thumbResponse = await robloxApi.getThumbnails(assetIds, '150x150');
      
      if (thumbResponse && thumbResponse.data) {
        thumbResponse.data.forEach(thumbInfo => {
          const { targetId, state } = thumbInfo;
          
          let finalStatus = 'Unknown';
          switch (state) {
            case 'Completed':
              finalStatus = 'Approved';
              break;
            case 'InReview':
            case 'Pending':
              finalStatus = 'Reviewing';
              break;
            case 'Blocked':
            case 'Error':
              finalStatus = 'Rejected';
              break;
          }
          
          if (finalStatus === 'Approved' || finalStatus === 'Rejected') {
            statusUpdates.push({
              assetId: targetId,
              status: finalStatus,
              userId: userId,
              creatorId: userId
            });
          }
        });
      }
    } catch (error) {
      console.log('Background: Erro ao verificar thumbnails:', error);
    }

    const checkedIds = new Set(statusUpdates.map(u => u.assetId.toString()));
    const remainingIds = assetIds.filter(id => !checkedIds.has(id.toString()));
    
    if (remainingIds.length > 0) {
      try {
        const moderationResponse = await robloxApi.getDevelopAssets(remainingIds);
        
        if (moderationResponse && moderationResponse.data) {
          moderationResponse.data.forEach(assetInfo => {
            const { id, moderationResult } = assetInfo;
            
            if (moderationResult && moderationResult.moderationState) {
              const status = moderationResult.moderationState;
              
              if (status === 'Approved' || status === 'Rejected' || status === 'Blocked') {
                const finalStatus = status === 'Blocked' ? 'Rejected' : status;
                statusUpdates.push({
                  assetId: id,
                  status: finalStatus,
                  userId: userId,
                  creatorId: userId
                });
              }
            }
          });
        }
      } catch (error) {
        console.log('Background: Erro ao verificar moderação:', error);
      }
    }

    if (statusUpdates.length > 0) {
      await batchUpdateAssetStatus(statusUpdates);
      console.log(`Background: Atualizados ${statusUpdates.length} status de assets`);
    }

  } catch (error) {
    console.error('Background: Erro na verificação automática:', error);
  } finally {
    isCheckingStatus = false;
  }
}

async function monitorUserChanges() {
  const currentUser = await robloxApi.getAuthenticatedUser();
  const currentUserId = currentUser ? currentUser.id.toString() : null;
  
  if (currentUserId !== lastUserId) {
    if (currentUserId) {
      startStatusMonitoring();
    } else {
      stopStatusMonitoring();
      lastUserId = null;
    }
  }
}

chrome.runtime.onStartup.addListener(() => {
  setTimeout(startStatusMonitoring, 3000);
});

chrome.runtime.onInstalled.addListener(() => {
  setTimeout(startStatusMonitoring, 3000);
});

setInterval(monitorUserChanges, 60000);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.action === "getCSRF") {
        const csrfToken = await robloxApi.fetchCsrfToken();
        sendResponse({ success: true, data: csrfToken });

      } else if (msg.action === "getAssetUrl") {
        const { assetId } = msg;
        const data = await robloxApi.getAssetDeliveryUrls([assetId]);
        sendResponse({ success: true, data: data[0].location });

      } else if (msg.action === "getThumbnails") {
        const { assetIds } = msg;
        const { data } = await robloxApi.getThumbnails(assetIds, '150x150');
        sendResponse({ success: true, data });

      } else if (msg.action === "checkThumbnailStatus") {
        const { assetIds } = msg;
        
        if (!assetIds || assetIds.length === 0) {
          return sendResponse({ success: true, data: [] });
        }

        try {
          const { data } = await robloxApi.getThumbnails(assetIds, '150x150');
          
          const statusData = data.map(thumb => ({
            id: thumb.targetId,
            state: thumb.state,
            imageUrl: thumb.imageUrl
          }));
          
          sendResponse({ success: true, data: statusData });
        } catch (error) {
          sendResponse({ success: false, error: error.message });
        }
        
      } else if (msg.action === "saveToHistory") {
        const { originalName, variations } = msg.data;
        
        const user = await robloxApi.getAuthenticatedUser();
        const currentUserId = user ? user.id.toString() : null;

        const variationsWithIds = variations.map(variation => {
          const byteCharacters = atob(variation.data.split(',')[1]);
          const byteNumbers = new Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
          }
          const byteArray = new Uint8Array(byteNumbers);
          const blob = new Blob([byteArray], { type: variation.type });
          return {
            file: new File([blob], variation.name, { type: variation.type }),
            assetId: variation.assetId
          };
        });
        
        await saveGenerationToHistory(originalName, variationsWithIds, currentUserId);
        
        if (currentUserId && variationsWithIds.length > 0) {
          const initialStatusUpdates = variationsWithIds
            .filter(v => v.assetId && v.assetId !== 'undefined' && v.assetId !== 'null')
            .map(v => ({
              assetId: v.assetId,
              status: 'pending',
              userId: currentUserId,
              creatorId: currentUserId
            }));
          
          if (initialStatusUpdates.length > 0) {
            await batchUpdateAssetStatus(initialStatusUpdates);
          }
          
          if (!statusCheckInterval) {
            startStatusMonitoring();
          }
        }
        
        sendResponse({ success: true });

      } else if (msg.action === "getCurrentUserId") {
        const user = await robloxApi.getAuthenticatedUser();
        sendResponse({ success: !!user, data: user ? user.id : null });

      } else if (msg.action === "saveAssetStatus") {
        const { assetId, status, userId } = msg;
        
        const currentUser = await robloxApi.getAuthenticatedUser();
        const currentUserId = currentUser ? currentUser.id.toString() : null;
        
        if (currentUserId && currentUserId === userId) {
          await saveAssetStatus(assetId, status, userId, currentUserId);
        }
        
        sendResponse({ success: true });

      } else if (msg.action === "clearAssetStatus") {
        const { assetId, userId } = msg;
        await clearAssetStatus(assetId, userId);
        sendResponse({ success: true });

      } else if (msg.action === "getModerationStatus") {
        const { assetIds } = msg;
        if (!assetIds || !assetIds.length) {
          return sendResponse({ success: true, data: [] });
        }
        
        const currentUser = await robloxApi.getAuthenticatedUser();
        const currentUserId = currentUser ? currentUser.id.toString() : null;
        
        let statusData = [];
        const processedIds = new Set();

        try {
          const thumbResult = await robloxApi.getThumbnails(assetIds);
          
          thumbResult.data.forEach(thumb => {
            if (!thumb || !thumb.targetId) return;
            
            let moderationState = 'Unknown';
            switch (thumb.state) {
              case 'Completed':
                moderationState = 'Approved';
                break;
              case 'InReview':
              case 'Pending':
                moderationState = 'Reviewing';
                break;
              case 'Blocked':
              case 'Error':
                moderationState = 'Rejected';
                break;
              default:
                console.log(`Background: Estado desconhecido do thumbnail: ${thumb.state} para asset ${thumb.targetId}`);
                moderationState = 'Unknown';
            }

            if (moderationState !== 'Unknown') {
              statusData.push({ 
                id: thumb.targetId, 
                moderationResult: { moderationState } 
              });
              processedIds.add(thumb.targetId.toString());
              
              if (currentUserId && (moderationState === 'Approved' || moderationState === 'Rejected')) {
                saveAssetStatus(thumb.targetId, moderationState, currentUserId, currentUserId);
              }
            }
          });
        } catch (error) {
          console.log('Background: Erro ao verificar thumbnails:', error);
        }

        const remainingIds = assetIds.filter(id => !processedIds.has(id.toString()));
        if (remainingIds.length > 0) {
          try {
            const developResult = await robloxApi.getDevelopAssets(remainingIds);
            
            (developResult.data || []).forEach(asset => {
              if (asset && asset.id && asset.moderationResult) {
                statusData.push({ 
                  id: asset.id, 
                  moderationResult: asset.moderationResult 
                });
                processedIds.add(asset.id.toString());
                
                if (currentUserId && asset.moderationResult.moderationState) {
                  const status = asset.moderationResult.moderationState;
                  if (status === 'Approved' || status === 'Rejected' || status === 'Blocked') {
                    const finalStatus = status === 'Blocked' ? 'Rejected' : status;
                    saveAssetStatus(asset.id, finalStatus, currentUserId, currentUserId);
                  }
                }
              }
            });
          } catch (error) {
            console.log('Background: Erro ao verificar develop API:', error);
          }
        }
        
        const finalCheckIds = assetIds.filter(id => !processedIds.has(id.toString()));
        if (finalCheckIds.length > 0) {
          try {
            const deliveryResult = await robloxApi.getAssetDeliveryUrls(finalCheckIds);
            deliveryResult.forEach(item => {
              let finalStatus = 'Unknown';
              if (item.location && item.location.startsWith('http')) {
                finalStatus = 'Approved';
              } else if (item.errors && item.errors.length > 0) {
                const hasModeratedError = item.errors.some(e => 
                  e.code === 6 || 
                  e.message.toLowerCase().includes('moderated') ||
                  e.message.toLowerCase().includes('blocked') ||
                  e.message.toLowerCase().includes('rejected')
                );
                finalStatus = hasModeratedError ? 'Rejected' : 'Unknown';
              }
              
              statusData.push({ 
                id: item.requestId, 
                moderationResult: { moderationState: finalStatus } 
              });
              processedIds.add(item.requestId.toString());
              
              if (currentUserId && (finalStatus === 'Approved' || finalStatus === 'Rejected')) {
                saveAssetStatus(item.requestId, finalStatus, currentUserId, currentUserId);
              }
            });
          } catch (error) {
            console.log('Background: Erro ao verificar delivery API:', error);
          }
        }

        sendResponse({ success: true, data: statusData });
        
      } else if (msg.action === "uploadAudio") {
        const { name, fileAsBase64, target } = msg.data;
        const uploadResult = await robloxApi.uploadAudio(name, fileAsBase64, target);
        sendResponse({ success: true, data: uploadResult });

      } else if (msg.action === "startStatusMonitoring") {
        await startStatusMonitoring();
        sendResponse({ success: true });

      } else if (msg.action === "stopStatusMonitoring") {
        stopStatusMonitoring();
        sendResponse({ success: true });

      } else {
        throw new Error("Unknown action: " + msg.action);
      }
    } catch (err) {
      sendResponse({ success: false, error: err.message });
    }
  })();
  return true; 
});