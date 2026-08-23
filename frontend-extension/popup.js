const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const resetBtn = document.getElementById('resetBtn');
const statusDiv = document.getElementById('status');
const errorBox = document.getElementById('errorBox');

// --- Helper: Show/hide error box ---
function showError(msg) {
  errorBox.style.display = 'block';
  errorBox.innerText = "⚠ " + msg;
}

function clearError() {
  errorBox.style.display = 'none';
  errorBox.innerText = '';
  chrome.storage.local.remove("lastError");
}

// --- Poll for background errors and display them ---
function checkForBackgroundErrors() {
  chrome.storage.local.get(["lastError"], (result) => {
    if (result.lastError) {
      showError(result.lastError);
    }
  });
}

// --- Restore button state on popup load ---
chrome.storage.local.get(["isRecording", "lastError"], (result) => {
  if (result.isRecording) {
    startBtn.style.display = 'none';
    stopBtn.style.display = 'block';
    resetBtn.style.display = 'block';
    statusDiv.innerText = "Status: Still capturing in background...";
  } else {
    startBtn.style.display = 'block';
    stopBtn.style.display = 'none';
    resetBtn.style.display = 'none';
    statusDiv.innerText = "Status: Idle.";
  }
  // Show any errors from the last session
  if (result.lastError) {
    showError(result.lastError);
    resetBtn.style.display = 'block';
  }
});


startBtn.addEventListener('click', async () => {
  clearError();
  statusDiv.innerText = "Status: Checking backend server...";

  // --- Pre-flight: check if backend is reachable ---
  try {
    const healthCheck = await fetch('http://127.0.0.1:5000/docs', { method: 'GET', signal: AbortSignal.timeout(3000) });
    if (!healthCheck.ok && healthCheck.status !== 404) {
      // Server responded but with an unexpected error
      showError(`Backend server responded with status ${healthCheck.status}. Check the server logs.`);
    }
  } catch (err) {
    showError("Cannot reach backend server at 127.0.0.1:5000. Make sure the Python server is running (python app.py).");
    statusDiv.innerText = "Status: Backend offline.";
    return;
  }

  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    showError("No active tab found.");
    return;
  }

  let fallbackRequired = false;

  try {
    statusDiv.innerText = "Status: Registering session...";
    const sessionData = new FormData();
    sessionData.append('video_url', tab.url);

    const response = await fetch('http://127.0.0.1:5000/start-session', { method: 'POST', body: sessionData });
    const result = await response.json();
    if (result.status === "fallback_to_audio") {
      fallbackRequired = true;
    }
  } catch (err) {
    console.warn("Session registration failed, defaulting to audio fallback.", err);
    showError("Session registration failed. Will attempt audio capture as fallback.");
    fallbackRequired = true; 
  }

  // Persist the recording state and active tab ID
  chrome.storage.local.set({ isRecording: true, recordingTabId: tab.id });

  if (fallbackRequired) {
    statusDiv.innerText = "Status: Locking background audio mixer...";
    // Capture the target stream ID natively inside the popup context
    try {
      await new Promise((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }, (streamId) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!streamId) {
            reject(new Error("No stream ID returned. The tab may already be captured by another extension."));
            return;
          }
          // Send this key token straight to our offscreen document worker!
          chrome.runtime.sendMessage({
            action: "START_OFFSCREEN_CAPTURE",
            streamId: streamId
          });
          resolve();
        });
      });
    } catch (captureErr) {
      const errMsg = captureErr.message || String(captureErr);
      if (errMsg.includes("active")) {
        showError("This tab already has an active audio stream. Try closing other extensions that capture audio, or click 'Reset Extension' and try again.");
      } else {
        showError(`Tab audio capture failed: ${errMsg}`);
      }
      // Don't block frame capture — we can still get screenshots even without audio
      console.warn("Audio capture failed, continuing with frame capture only:", errMsg);
    }
  }

  // Inject content frame snapshots into the active target webpage tab (including sub-frames)
  statusDiv.innerText = "Status: Initializing presentation assets...";
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: initializeCaptureEngine
    });
  } catch (scriptErr) {
    // Some frames may reject injection (e.g. chrome:// frames) — that's okay,
    // as long as the main frame or at least one frame succeeds.
    console.warn(`Script injection partial failure: ${scriptErr.message}`);
    // Try main frame only as fallback
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: initializeCaptureEngine
      });
    } catch (mainFrameErr) {
      showError(`Cannot inject capture script into this tab: ${mainFrameErr.message}. Try on a regular webpage.`);
      chrome.storage.local.set({ isRecording: false, recordingTabId: null });
      startBtn.style.display = 'block';
      stopBtn.style.display = 'none';
      resetBtn.style.display = 'none';
      return;
    }
  }

  chrome.tabs.sendMessage(tab.id, { action: "START" }, (pageResponse) => {
    startBtn.style.display = 'none';
    stopBtn.style.display = 'block';
    resetBtn.style.display = 'block';
    statusDiv.innerText = "Status: Recording! You can safely switch tabs now.";
  });
});

stopBtn.addEventListener('click', async () => {
  clearError();
  statusDiv.innerText = "Status: Compiling presentation...";

  // Retrieve the recording tab ID from storage to send the STOP message to the correct tab
  chrome.storage.local.get(["recordingTabId"], (result) => {
    const targetTabId = result.recordingTabId;
    if (targetTabId) {
      // Halt webpage canvas frame snapshot capture loops on the original tab
      chrome.tabs.sendMessage(targetTabId, { action: "STOP" });
    }

    // Order background worker to wrap up and finalize downloads
    chrome.runtime.sendMessage({ action: "STOP_OFFSCREEN_CAPTURE" }, (response) => {
      // Reset recording states
      chrome.storage.local.set({ isRecording: false, recordingTabId: null }, () => {
        startBtn.style.display = 'block';
        stopBtn.style.display = 'none';
        resetBtn.style.display = 'none';
        statusDiv.innerText = "Status: Complete! Check your downloads.";
        // Check for any errors that occurred during finalization (delayed)
        setTimeout(checkForBackgroundErrors, 3000);
      });
    });
  });
});

// --- Reset button: force-clears all state ---
resetBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: "RESET_EXTENSION" }, () => {
    clearError();
    chrome.storage.local.set({ isRecording: false, recordingTabId: null });
    startBtn.style.display = 'block';
    stopBtn.style.display = 'none';
    resetBtn.style.display = 'none';
    statusDiv.innerText = "Status: Reset complete. Ready to capture.";
  });
});

function initializeCaptureEngine() {
  if (window.hasCaptureEngineInit) return;
  window.hasCaptureEngineInit = true;
  window.frameIntervalId = null;
  window._videoPptCrossOriginFallback = false; // Track if we need screenshot fallback

  // Deep search for video elements — traverses shadow DOM roots and nested elements
  function getAllVideoElements() {
    const videos = [];
    
    function searchNode(root) {
      // Find direct video elements
      const directVideos = root.querySelectorAll('video');
      directVideos.forEach(v => videos.push(v));
      
      // Traverse shadow DOM roots
      const allElements = root.querySelectorAll('*');
      allElements.forEach(el => {
        if (el.shadowRoot) {
          searchNode(el.shadowRoot);
        }
      });
    }
    
    searchNode(document);
    return videos;
  }

  // Dynamically select the largest visible video element (i.e. the presentation/screen share)
  function getTargetVideoElement() {
    const videos = getAllVideoElements();
    if (videos.length === 0) return null;
    
    // Prioritize visible, playing videos with dimensions
    const activeVideos = videos.filter(v => v.videoWidth > 0 && v.videoHeight > 0 && !v.paused);
    if (activeVideos.length === 0) {
      const dimensionVideos = videos.filter(v => v.videoWidth > 0 && v.videoHeight > 0);
      if (dimensionVideos.length === 0) return videos[0];
      return dimensionVideos.reduce((largest, current) => {
        return (current.videoWidth * current.videoHeight > largest.videoWidth * largest.videoHeight) ? current : largest;
      }, dimensionVideos[0]);
    }
    
    return activeVideos.reduce((largest, current) => {
      return (current.videoWidth * current.videoHeight > largest.videoWidth * largest.videoHeight) ? current : largest;
    }, activeVideos[0]);
  }

  // Try to capture a frame from the video element via canvas.
  // Returns a Blob on success, or null if the canvas is tainted (cross-origin).
  function tryCanvasCapture(video) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || video.clientWidth || 1280;
      canvas.height = video.videoHeight || video.clientHeight || 720;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      
      // Test if the canvas is tainted by attempting to read a pixel
      // This will throw a SecurityError if cross-origin restrictions apply
      ctx.getImageData(0, 0, 1, 1);
      
      return new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.7);
      });
    } catch (securityErr) {
      // Canvas is tainted — cross-origin video source
      console.warn("Video PPT Extension: Canvas tainted (cross-origin video). Will request screenshot fallback.", securityErr.message);
      return null;
    }
  }

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "START") {
      window.frameIntervalId = setInterval(async () => {
        const video = getTargetVideoElement();
        if (!video) {
          console.log("Video PPT Extension: No active video element found on this tick.");
          return;
        }

        const currentTime = video.currentTime || 0;
        let frameBlob = null;

        // Attempt 1: Direct canvas capture (works for same-origin and CORS-enabled videos)
        if (!window._videoPptCrossOriginFallback) {
          frameBlob = await tryCanvasCapture(video);
          if (!frameBlob) {
            // Mark that this site needs screenshot fallback for all future ticks
            window._videoPptCrossOriginFallback = true;
            console.log("Video PPT Extension: Switching to screenshot fallback mode for this site.");
          }
        }

        // Attempt 2: Request a visible tab screenshot from the background/service worker
        if (!frameBlob) {
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              chrome.runtime.sendMessage({ action: "CAPTURE_SCREENSHOT" }, (response) => {
                if (chrome.runtime.lastError) {
                  reject(new Error(chrome.runtime.lastError.message));
                  return;
                }
                if (response && response.dataUrl) {
                  resolve(response.dataUrl);
                } else {
                  reject(new Error(response?.error || "No screenshot data returned"));
                }
              });
            });
            // Convert data URL to Blob
            const res = await fetch(dataUrl);
            frameBlob = await res.blob();
          } catch (screenshotErr) {
            console.error("Video PPT Extension: Screenshot fallback also failed:", screenshotErr.message);
            return; // Skip this tick entirely
          }
        }

        if (!frameBlob) return;

        const formData = new FormData();
        formData.append('frame', frameBlob, `frame_${Date.now()}.jpg`);
        formData.append('timestamp', currentTime);

        fetch('http://127.0.0.1:5000/upload-frame', { method: 'POST', body: formData })
          .catch(err => console.error("FastAPI backend error:", err));
      }, 5000);

      sendResponse({ status: "started" });
    }

    if (request.action === "STOP") {
      if (window.frameIntervalId) {
        clearInterval(window.frameIntervalId);
        window.frameIntervalId = null;
      }
      window._videoPptCrossOriginFallback = false;
      sendResponse({ status: "stopped" });
    }
    return true;
  });
}