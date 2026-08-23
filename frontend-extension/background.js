let mediaRecorder = null;
let audioChunks = [];

// --- Helper: Write error to storage so popup can display it ---
function setError(message) {
  console.error("Extension Error:", message);
  chrome.storage.local.set({ lastError: message });
}

function clearError() {
  chrome.storage.local.remove("lastError");
}

chrome.runtime.onMessage.addListener(async (request, sender, sendResponse) => {
  
  // Restore support for runtime queries
  if (request.action === "CHECK_RECORDING_STATUS") {
    chrome.storage.local.get(["isRecording"], (result) => {
      sendResponse({ isRecording: !!result.isRecording });
    });
    return true;
  }

  // Screenshot fallback for cross-origin video frames
  if (request.action === "CAPTURE_SCREENSHOT") {
    try {
      // Determine which tab to capture — use the sender's tab or fall back to the recording tab
      const tabId = sender?.tab?.id;
      if (!tabId) {
        sendResponse({ error: "No tab context available for screenshot" });
        return true;
      }
      // Get the tab to find its windowId
      const tab = await chrome.tabs.get(tabId);
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 70 });
      sendResponse({ dataUrl: dataUrl });
    } catch (err) {
      console.error("Screenshot capture failed:", err);
      sendResponse({ error: err.message || "Screenshot capture failed" });
    }
    return true;
  }

  if (request.action === "START_OFFSCREEN_CAPTURE") {
    clearError();
    chrome.storage.local.set({ isRecording: true });
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (contexts.length === 0) {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['USER_MEDIA'],
        justification: 'Recording tab audio mixer streams uninterrupted'
      });
    }
    
    chrome.runtime.sendMessage({
      action: "START_RECORDING",
      streamId: request.streamId
    });
    sendResponse({ status: "bg_handshake_ok" });
  }

  if (request.action === "STOP_OFFSCREEN_CAPTURE") {
    chrome.storage.local.set({ isRecording: false, recordingTabId: null });
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (contexts.length > 0) {
      chrome.runtime.sendMessage({ action: "STOP_RECORDING" });
    } else {
      // Direct finalize for native transcript path (no offscreen audio recorded)
      finalizePresentation();
    }
    sendResponse({ status: "bg_stop_sent" });
  }

  if (request.action === "OFFSCREEN_AUDIO_READY") {
    try {
      const res = await fetch(request.dataUrl);
      const audioBlob = await res.blob();
      const formData = new FormData();
      formData.append('audio', audioBlob, 'captured_audio.webm');
      
      const uploadResponse = await fetch('http://127.0.0.1:5000/process-audio', { method: 'POST', body: formData });
      
      if (!uploadResponse.ok) {
        setError(`Audio processing failed: Server returned ${uploadResponse.status}`);
        // Still attempt finalization — the backend may have a YouTube transcript available
      } else {
        const result = await uploadResponse.json();
        if (result.status === "whisper_failed") {
          setError(`Audio transcription failed: ${result.error || 'Unknown whisper error'}`);
          // Still attempt finalization — might have a fallback transcript
        }
      }
    } catch (err) {
      setError(`Audio upload failed: Backend server unreachable. Is it running? (${err.message})`);
      // Still attempt finalization in case a YouTube transcript was already saved
    }
    finalizePresentation();
  }

  // Handle offscreen capture failures reported by offscreen.js
  if (request.action === "OFFSCREEN_CAPTURE_FAILED") {
    setError(request.error || "Audio capture failed in offscreen document.");
    // Don't call finalizePresentation here — wait for STOP to trigger it
    sendResponse({ status: "error_noted" });
  }

  // Handle extension reset
  if (request.action === "RESET_EXTENSION") {
    chrome.storage.local.set({ isRecording: false, recordingTabId: null });
    clearError();
    // Close offscreen document if active
    try {
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
      if (contexts.length > 0) {
        await chrome.offscreen.closeDocument();
      }
    } catch (e) {
      console.warn("Reset: offscreen cleanup error:", e);
    }
    sendResponse({ status: "reset_complete" });
  }

  return true;
});


function finalizePresentation() {
  clearError();
  fetch('http://127.0.0.1:5000/finalize-ppt', { method: 'POST' })
    .then(async (response) => {
      // Check if the server returned an error JSON instead of a file
      const contentType = response.headers.get('Content-Type') || '';
      
      if (!response.ok || contentType.includes('application/json')) {
        // Server returned an error response — parse it and surface the message
        const errorData = await response.json();
        const errorMsg = errorData.error || `Server error ${response.status}`;
        setError(`Presentation generation failed: ${errorMsg}`);
        return;
      }
      
      // Valid PPTX file response — proceed with download
      const blob = await response.blob();
      const reader = new FileReader();
      reader.onloadend = function () {
        chrome.downloads.download({
          url: reader.result,
          filename: `Presentation_${Date.now()}.pptx`,
          saveAs: true
        });
        // Close offscreen document safely if active
        chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).then((contexts) => {
          if (contexts.length > 0) {
            chrome.offscreen.closeDocument();
          }
        });
      };
      reader.readAsDataURL(blob);
    })
    .catch(err => {
      setError(`Cannot reach backend to generate presentation. Is the server running? (${err.message})`);
    });
}