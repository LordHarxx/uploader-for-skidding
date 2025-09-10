import { loadGenerationHistory, clearHistory, loadAssetStatus } from './db.js';

let autoRefreshInterval = null;
let currentUserId = null;

function getMsg(key) {
  return chrome.i18n.getMessage(key);
}

async function fetchCurrentUserId() {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ action: 'getCurrentUserId' }, response => {
      if (response && response.success) {
        resolve(response.data);
      } else {
        resolve(null);
      }
    });
  });
}

async function revalidateCurrentUser() {
  const newUserId = await fetchCurrentUserId();
  const userChanged = currentUserId !== newUserId;
  currentUserId = newUserId;
  return userChanged;
}

document.addEventListener('DOMContentLoaded', async () => {
  const container = document.getElementById('history-container');

  currentUserId = await fetchCurrentUserId();

  async function loadHistory() {
    try {
      await revalidateCurrentUser();
      
      const records = await loadGenerationHistory();
      
      if (records.length === 0) {
        container.innerHTML = `<p>${getMsg('history_no_records')}</p>`;
        return;
      }

      await renderHistory(records);
    } catch (err) {
      container.innerHTML = `<p>${getMsg('history_load_error')}${err.message}</p>`;
    }
  }
  
  async function renderHistory(records) {
    container.innerHTML = ''; 
    const allAssetIds = [];

    for (const record of records) {
      const itemDiv = document.createElement('div');
      itemDiv.className = 'history-item';

      const date = new Date(record.timestamp).toLocaleString();
      
      const isOwner = !record.ownerUserId || !currentUserId || record.ownerUserId === currentUserId.toString();
      const ownershipWarning = !isOwner ? `<div class="ownership-warning">${getMsg('history_ownership_warning')}</div>` : '';
      
      itemDiv.innerHTML = `
        <div class="history-header">
          ${getMsg('history_original_file')}<span>${record.originalName}</span><br>
          ${getMsg('history_generated_on')}<span>${date}</span><br>
          ${getMsg('history_variations_count')}<span>${record.variations ? record.variations.length : 0}</span>
          ${ownershipWarning}
        </div>
        <ul class="variation-list"></ul>
      `;

      const ul = itemDiv.querySelector('.variation-list');
      
      if (record.variations && Array.isArray(record.variations)) {
        for (const variation of record.variations) {
          const li = document.createElement('li');
          li.className = 'variation-item';

          const hasValidAssetId = variation.assetId && variation.assetId !== 'undefined' && variation.assetId !== 'null';
          
          if (hasValidAssetId) {
            li.setAttribute('data-asset-id', variation.assetId);
            li.setAttribute('data-owner-id', record.ownerUserId || '');
            allAssetIds.push({
              id: variation.assetId,
              ownerId: record.ownerUserId
            });
          }

          const fileInfo = document.createElement('div');
          fileInfo.className = 'file-info';
          
          const fileNameSpan = document.createElement('span');
          fileNameSpan.textContent = variation.name;
          
          const sizeSpan = document.createElement('small');
          sizeSpan.className = 'file-size';
          sizeSpan.textContent = `(${(variation.size / 1024 / 1024).toFixed(2)} MB)`;

          const statusSpan = document.createElement('span');
          statusSpan.className = 'status-badge';

          if (!hasValidAssetId) {
            statusSpan.textContent = getMsg('history_status_no_id') || 'Upload Falhou';
            statusSpan.className = 'status-badge status-failed';
          } else if (!currentUserId) {
            statusSpan.textContent = getMsg('history_status_login_required');
            statusSpan.className = 'status-badge status-login-required';
          } else {
            const cachedStatus = await loadAssetStatus(variation.assetId, currentUserId);
            
            if (cachedStatus) {
              updateStatusBadge(statusSpan, cachedStatus.status);
              
              if (cachedStatus.isPersistent && cachedStatus.creatorId === currentUserId) {
                const persistentIndicator = document.createElement('small');
                persistentIndicator.className = 'persistent-indicator';
                persistentIndicator.textContent = ' ✓';
                persistentIndicator.title = 'Status salvo permanentemente';
                statusSpan.appendChild(persistentIndicator);
              }
            } else if (!isOwner) {
              statusSpan.textContent = getMsg('history_status_other_account');
              statusSpan.className = 'status-badge status-other-account';
            } else {
              statusSpan.textContent = getMsg('history_status_checking') || 'Verificando...';
              statusSpan.className = 'status-badge status-checking';
            }
          }

          fileInfo.appendChild(fileNameSpan);
          fileInfo.appendChild(sizeSpan);
          fileInfo.appendChild(statusSpan);

          const downloadBtn = document.createElement('button');
          downloadBtn.className = 'download-btn';
          downloadBtn.textContent = getMsg('history_download_button');
          downloadBtn.onclick = () => {
            try {
              const url = URL.createObjectURL(variation.blob);
              const a = document.createElement('a');
              a.style.display = 'none';
              a.href = url;
              a.download = variation.name;
              document.body.appendChild(a);
              a.click();
              URL.revokeObjectURL(url);
              a.remove();
            } catch (error) {
              alert(getMsg('history_download_error') + error.message);
            }
          };

          li.appendChild(fileInfo);
          li.appendChild(downloadBtn);
          ul.appendChild(li);
        }
      } else {
        const li = document.createElement('li');
        li.textContent = getMsg('history_no_variations');
        ul.appendChild(li);
      }

      container.appendChild(itemDiv);
    }

    const userAssets = allAssetIds.filter(asset => 
      !asset.ownerId || asset.ownerId === currentUserId?.toString()
    );
    
    if (userAssets.length > 0 && currentUserId) {
      const assetsToCheck = [];
      for (const asset of userAssets) {
        const cachedStatus = await loadAssetStatus(asset.id, currentUserId);
        if (!cachedStatus || !cachedStatus.isPersistent) {
          assetsToCheck.push(asset.id);
        }
      }
      
      if (assetsToCheck.length > 0) {
        fetchAndDisplayStatuses(assetsToCheck);
        startAutoRefresh(assetsToCheck);
      }
    }
  }

  function isRecentCache(lastChecked) {
    if (!lastChecked) return false;
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    return new Date(lastChecked) > fiveMinutesAgo;
  }

  function updateStatusBadge(statusSpan, status) {
    let statusText = getMsg('history_status_unknown');
    let statusClass = 'status-unknown';

    switch(status) {
      case 'Approved':
      case 'Completed':
        statusText = getMsg('history_status_approved') || 'Aprovado';
        statusClass = 'status-approved';
        break;
      case 'Reviewing':
      case 'InReview':
      case 'pending':
        statusText = getMsg('history_status_reviewing') || 'Em Revisão';
        statusClass = 'status-reviewing';
        break;
      case 'Rejected':
      case 'Blocked':
        statusText = getMsg('history_status_rejected_banned') || 'Rejeitado';
        statusClass = 'status-rejected';
        break;
      case 'Failed':
        statusText = getMsg('history_status_failed') || 'Falhou';
        statusClass = 'status-failed';
        break;
      default:
        statusText = getMsg('history_status_unknown') || 'Desconhecido';
        statusClass = 'status-unknown';
    }
    
    statusSpan.innerHTML = '';
    statusSpan.textContent = statusText;
    statusSpan.className = `status-badge ${statusClass}`;
  }

  async function fetchAndDisplayStatuses(assetIds) {
    const userChanged = await revalidateCurrentUser();
    
    if (!currentUserId) {
      document.querySelectorAll('.variation-item[data-asset-id]').forEach(li => {
        const statusSpan = li.querySelector('.status-badge');
        if (statusSpan && !statusSpan.querySelector('.persistent-indicator')) {
          statusSpan.textContent = getMsg('history_status_login_required');
          statusSpan.className = 'status-badge status-login-required';
        }
      });
      return;
    }

    if (!assetIds || assetIds.length === 0) {
      return;
    }

    if (userChanged) {
      document.querySelectorAll('.variation-item[data-asset-id]').forEach(async li => {
        const assetId = li.getAttribute('data-asset-id');
        const ownerId = li.getAttribute('data-owner-id');
        const statusSpan = li.querySelector('.status-badge');
        
        if (!ownerId || ownerId === currentUserId.toString()) {
          const cachedStatus = await loadAssetStatus(assetId, currentUserId);
          
          if (cachedStatus) {
            updateStatusBadge(statusSpan, cachedStatus.status);
            
            if (cachedStatus.isPersistent && cachedStatus.creatorId === currentUserId) {
              const persistentIndicator = document.createElement('small');
              persistentIndicator.className = 'persistent-indicator';
              persistentIndicator.textContent = ' ✓';
              persistentIndicator.title = 'Status salvo permanentemente';
              statusSpan.appendChild(persistentIndicator);
            }
          } else {
            statusSpan.textContent = getMsg('history_status_checking') || 'Verificando...';
            statusSpan.className = 'status-badge status-checking';
          }
        } else {
          statusSpan.textContent = getMsg('history_status_other_account');
          statusSpan.className = 'status-badge status-other-account';
        }
      });
    }

    try {
      const thumbResponse = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ action: 'checkThumbnailStatus', assetIds }, resolve);
      });

      const processedIds = new Set();

      if (thumbResponse && thumbResponse.success && thumbResponse.data) {
        for (const thumbInfo of thumbResponse.data) {
          const { id, state } = thumbInfo;
          const li = document.querySelector(`.variation-item[data-asset-id="${id}"]`);
          
          if (li) {
            const ownerId = li.getAttribute('data-owner-id');
            const statusSpan = li.querySelector('.status-badge');
            
            if (!currentUserId) {
              statusSpan.textContent = getMsg('history_status_login_required');
              statusSpan.className = 'status-badge status-login-required';
              continue;
            }
            
            if (ownerId && ownerId !== currentUserId.toString()) {
              statusSpan.textContent = getMsg('history_status_other_account');
              statusSpan.className = 'status-badge status-other-account';
              continue;
            }
            
            const cachedStatus = await loadAssetStatus(id, currentUserId);
            if (cachedStatus && cachedStatus.isPersistent) {
              continue;
            }
            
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
              default:
                finalStatus = 'Unknown';
            }
            
            updateStatusBadge(statusSpan, finalStatus);
            processedIds.add(id.toString());
            
            if (finalStatus === 'Approved' || finalStatus === 'Rejected') {
              chrome.runtime.sendMessage({
                action: 'saveAssetStatus',
                assetId: id,
                status: finalStatus,
                userId: currentUserId
              });
              
              const persistentIndicator = document.createElement('small');
              persistentIndicator.className = 'persistent-indicator';
              persistentIndicator.textContent = ' ✓';
              persistentIndicator.title = 'Status salvo permanentemente';
              statusSpan.appendChild(persistentIndicator);
            }
          }
        }
      }

      const remainingIds = assetIds.filter(id => !processedIds.has(id.toString()));
      
      if (remainingIds.length > 0) {
        const response = await new Promise((resolve) => {
          chrome.runtime.sendMessage({ action: 'getModerationStatus', assetIds: remainingIds }, resolve);
        });

        if (response && response.success && response.data) {
          for (const assetInfo of response.data) {
            const { id, moderationResult } = assetInfo;
            const li = document.querySelector(`.variation-item[data-asset-id="${id}"]`);
            
            if (li && moderationResult) {
              const ownerId = li.getAttribute('data-owner-id');
              const statusSpan = li.querySelector('.status-badge');
              
              if (!currentUserId) {
                statusSpan.textContent = getMsg('history_status_login_required');
                statusSpan.className = 'status-badge status-login-required';
                continue;
              }
              
              if (ownerId && ownerId !== currentUserId.toString()) {
                statusSpan.textContent = getMsg('history_status_other_account');
                statusSpan.className = 'status-badge status-other-account';
                continue;
              }
              
              const cachedStatus = await loadAssetStatus(id, currentUserId);
              if (cachedStatus && cachedStatus.isPersistent) {
                continue;
              }
              
              const status = moderationResult.moderationState || 'Unknown';
              updateStatusBadge(statusSpan, status);
              processedIds.add(id.toString());
              
              if (status === 'Approved' || status === 'Rejected' || status === 'Blocked') {
                const finalStatus = status === 'Blocked' ? 'Rejected' : status;
                chrome.runtime.sendMessage({
                  action: 'saveAssetStatus',
                  assetId: id,
                  status: finalStatus,
                  userId: currentUserId
                });
                
                const persistentIndicator = document.createElement('small');
                persistentIndicator.className = 'persistent-indicator';
                persistentIndicator.textContent = ' ✓';
                persistentIndicator.title = 'Status salvo permanentemente';
                statusSpan.appendChild(persistentIndicator);
              }
            }
          }
        }
      }

      const stillUnknownIds = assetIds.filter(id => !processedIds.has(id.toString()));
      stillUnknownIds.forEach(id => {
        const li = document.querySelector(`.variation-item[data-asset-id="${id}"]`);
        if (li) {
          const statusSpan = li.querySelector('.status-badge');
          if (statusSpan.classList.contains('status-checking')) {
            updateStatusBadge(statusSpan, 'Unknown');
          }
        }
      });

    } catch (err) {
      document.querySelectorAll('.status-checking').forEach(span => {
        if (!span.querySelector('.persistent-indicator')) {
          span.textContent = getMsg('history_status_check_error') || 'Erro na Verificação';
          span.className = 'status-badge status-unknown';
        }
      });
    }
  }

  function startAutoRefresh(assetIds) {
    if (autoRefreshInterval) clearInterval(autoRefreshInterval);

    const hasReviewingAssets = () => {
      return document.querySelectorAll('.status-reviewing, .status-checking').length > 0;
    };

    autoRefreshInterval = setInterval(async () => {
      await revalidateCurrentUser();
      
      if (!hasReviewingAssets() || !currentUserId) {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = null;
        return;
      }
      
      const assetsToCheck = [];
      for (const assetId of assetIds) {
        const cachedStatus = await loadAssetStatus(assetId, currentUserId);
        if (!cachedStatus || !cachedStatus.isPersistent) {
          assetsToCheck.push(assetId);
        }
      }
      
      if (assetsToCheck.length > 0) {
        fetchAndDisplayStatuses(assetsToCheck);
      }
    }, 30000);
  }

  function stopAutoRefresh() {
    if (autoRefreshInterval) {
      clearInterval(autoRefreshInterval);
      autoRefreshInterval = null;
    }
  }

  const buttonContainer = document.createElement('div');
  buttonContainer.style.marginBottom = '20px';

  const clearBtn = document.createElement('button');
  clearBtn.textContent = getMsg('history_clear_button');
  clearBtn.className = 'action-btn btn-clear';
  clearBtn.style.cssText = `background-color: #dc3545; color: white; border: none; padding: 10px 20px; border-radius: 5px; cursor: pointer; margin-right: 10px;`;
  clearBtn.onclick = async () => {
    if (confirm(getMsg('history_clear_confirm'))) {
      try {
        stopAutoRefresh();
        await clearHistory();
        container.innerHTML = `<p>${getMsg('history_clear_success')}</p>`;
        setTimeout(loadHistory, 1000);
      } catch (error) {
        alert(getMsg('history_clear_error') + error.message);
      }
    }
  };

  const reloadBtn = document.createElement('button');
  reloadBtn.textContent = getMsg('history_reload_button');
  reloadBtn.className = 'action-btn btn-reload';
  reloadBtn.style.cssText = `background-color: #28a745; color: white; border: none; padding: 10px 20px; border-radius: 5px; cursor: pointer; margin-right: 10px;`;
  reloadBtn.onclick = () => {
    stopAutoRefresh();
    loadHistory();
  };

  const refreshStatusBtn = document.createElement('button');
  refreshStatusBtn.textContent = getMsg('history_refresh_status_button');
  refreshStatusBtn.className = 'action-btn btn-refresh-status';
  refreshStatusBtn.style.cssText = `background-color: #007bff; color: white; border: none; padding: 10px 20px; border-radius: 5px; cursor: pointer; margin-right: 10px;`;
  refreshStatusBtn.onclick = async () => {
    await revalidateCurrentUser();
    
    if (!currentUserId) {
      alert(getMsg('history_login_alert'));
      return;
    }

    const allAssetIds = [];
    document.querySelectorAll('.variation-item[data-asset-id]').forEach(el => {
      const assetId = el.getAttribute('data-asset-id');
      const ownerId = el.getAttribute('data-owner-id');
      
      if (assetId && (!ownerId || ownerId === currentUserId.toString())) {
        allAssetIds.push(assetId);
      }
    });
    
    if (allAssetIds.length > 0) {
      refreshStatusBtn.textContent = getMsg('history_updating_status_button');
      refreshStatusBtn.disabled = true;
      
      for (const assetId of allAssetIds) {
        const cachedStatus = await loadAssetStatus(assetId, currentUserId);
        if (!cachedStatus || !cachedStatus.isPersistent) {
          chrome.runtime.sendMessage({
            action: 'clearAssetStatus',
            assetId: assetId,
            userId: currentUserId
          });
        }
      }
      
      document.querySelectorAll('.status-badge').forEach(async badge => {
        const li = badge.closest('.variation-item[data-asset-id]');
        if (li) {
          const assetId = li.getAttribute('data-asset-id');
          const ownerId = li.getAttribute('data-owner-id');
          
          if (allAssetIds.includes(assetId)) {
            const cachedStatus = await loadAssetStatus(assetId, currentUserId);
            
            if (!cachedStatus || !cachedStatus.isPersistent) {
              badge.innerHTML = '';
              badge.textContent = getMsg('history_status_checking');
              badge.className = 'status-badge status-checking';
            }
          }
        }
      });
      
      const assetsToCheck = [];
      for (const assetId of allAssetIds) {
        const cachedStatus = await loadAssetStatus(assetId, currentUserId);
        if (!cachedStatus || !cachedStatus.isPersistent) {
          assetsToCheck.push(assetId);
        }
      }
      
      if (assetsToCheck.length > 0) {
        await fetchAndDisplayStatuses(assetsToCheck);
        startAutoRefresh(assetsToCheck);
      }
      
      refreshStatusBtn.textContent = getMsg('history_refresh_status_button');
      refreshStatusBtn.disabled = false;
    }
  };

  const startMonitoringBtn = document.createElement('button');
  startMonitoringBtn.textContent = getMsg('history_start_monitoring_button');
  startMonitoringBtn.className = 'action-btn btn-start-monitoring';
  startMonitoringBtn.style.cssText = `background-color: #17a2b8; color: white; border: none; padding: 10px 20px; border-radius: 5px; cursor: pointer;`;
  startMonitoringBtn.onclick = () => {
    chrome.runtime.sendMessage({ action: 'startStatusMonitoring' }, response => {
      if (response && response.success) {
        alert(getMsg('history_automatic_monitoring_alert'));
      }
    });
  };

  buttonContainer.appendChild(clearBtn);
  buttonContainer.appendChild(reloadBtn);
  buttonContainer.appendChild(refreshStatusBtn);
  buttonContainer.appendChild(startMonitoringBtn);
  
  container.parentNode.insertBefore(buttonContainer, container);

  await loadHistory();

  window.addEventListener('beforeunload', () => {
    stopAutoRefresh();
  });
});