
/**
 * Centralized module for all interactions with the Roblox APIs.
 */

/**
 * Attempts to obtain the CSRF token from various known endpoints.
 * @returns {Promise<string>} The CSRF token.
 */
export async function fetchCsrfToken() {
    const endpoints = [
        { url: "https://auth.roblox.com/v1/logout", method: "POST" },
        { url: "https://friends.roblox.com/v1/users/1/friends", method: "POST" }
    ];

    for (const endpoint of endpoints) {
        try {
            const response = await fetch(endpoint.url, {
                method: endpoint.method,
                credentials: "include"
            });
            const csrfToken = response.headers.get("x-csrf-token");
            if (csrfToken) {
                return csrfToken;
            }
        } catch (error) {
            console.warn(`API: Failed to obtain CSRF from ${endpoint.url}. Trying next...`);
            continue;
        }
    }
    
    throw new Error("API: CSRF token not found. Make sure the user is logged into the Roblox site.");
}

/**
 * Fetches the currently authenticated user.
 * @returns {Promise<object|null>} User data or null if not authenticated.
 */
export async function getAuthenticatedUser() {
    try {
        const response = await fetch("https://users.roblox.com/v1/users/authenticated", {
            method: "GET",
            credentials: "include"
        });
        if (response.ok) {
            return await response.json();
        }
        return null;
    } catch (error) {
        console.error("API: Error fetching authenticated user:", error);
        return null;
    }
}

/**
 * Fetches the download URLs for a list of assets.
 * @param {string[]} assetIds - Array of asset IDs.
 * @returns {Promise<object>} The API's JSON response.
 */
export async function getAssetDeliveryUrls(assetIds) {
    if (!assetIds || assetIds.length === 0) return [];
    
    const csrfToken = await fetchCsrfToken();
    const body = assetIds.map(id => ({
        requestId: String(id), // Ensure it's a string
        assetId: Number(id),   // Ensure it's a number
        assetType: "Audio" 
    }));

    const response = await fetch("https://assetdelivery.roblox.com/v1/assets/batch", {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            "X-CSRF-TOKEN": csrfToken,
            "Roblox-Browser-Asset-Request": "true"
        },
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`API: Failed to fetch asset URLs (Status ${response.status})`);
    }
    return await response.json();
}

/**
 * Fetches thumbnail data for a list of assets.
 * @param {string[]} assetIds - Array of asset IDs.
 * @param {string} size - The thumbnail size (e.g. "150x150").
 * @returns {Promise<object>} The API's JSON response.
 */
export async function getThumbnails(assetIds, size = '150x150') {
    if (!assetIds || assetIds.length === 0) return { data: [] };

    const url = `https://thumbnails.roblox.com/v1/assets?assetIds=${assetIds.join(",")}&returnPolicy=PlaceHolder&size=${size}&format=webp`;
    const response = await fetch(url, { credentials: "include" });

    if (!response.ok) {
        throw new Error(`API: Failed to fetch thumbnails (Status ${response.status})`);
    }
    return await response.json();
}

/**
 * Fetches asset information from the develop API, useful for moderation status.
 * @param {string[]} assetIds - Array of asset IDs.
 * @returns {Promise<object>} The API's JSON response.
 */
export async function getDevelopAssets(assetIds) {
    if (!assetIds || assetIds.length === 0) return { data: [] };

    const url = `https://develop.roblox.com/v1/assets?assetIds=${assetIds.join(',')}`;
    const response = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        headers: { 'Accept': 'application/json' }
    });

    if (!response.ok) {
        throw new Error(`API: Failed to fetch develop data (Status ${response.status})`);
    }
    return await response.json();
}

/**
 * Uploads an audio file to Roblox.
 * @param {string} name - The name of the audio.
 * @param {string} fileAsBase64 - The file content in Base64.
 * @param {object} target - Object with { type: 'user'|'group', groupId: '...' }.
 * @returns {Promise<object>} The API's JSON response for the upload.
 */
export async function uploadAudio(name, fileAsBase64, target) {
    const csrfToken = await fetchCsrfToken();
    const body = { 
        name: name, 
        file: fileAsBase64,
        description: "Audio content"
    };

    if (target.type === 'group' && target.groupId) {
        body.groupId = Number(target.groupId);
    }
    
    const response = await fetch("https://publish.roblox.com/v1/audio", {
        mode: "cors",
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            "X-CSRF-TOKEN": csrfToken
        },
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        const errorData = await response.json();
        console.error('API Upload Error:', response.status, errorData);
        throw new Error(`API: Upload failed (Status ${response.status})`);
    }

    return await response.json();
}