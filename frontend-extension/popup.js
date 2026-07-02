const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const statusDiv = document.getElementById('status');

// --- 1. POPUP UI EVENT LISTENERS ---

// When the user clicks "Start Capturing"
startBtn.addEventListener('click', async () => {
  statusDiv.innerText = "Status: Initializing...";
  
  // Get the current active browser tab
  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab) {
    statusDiv.innerText = "Status: No active tab found.";
    return;
  }

  // Inject the core capture engine functions into the webpage context
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: initializeCaptureEngine
  });

  // Send the "START" action message to the newly injected engine
  chrome.tabs.sendMessage(tab.id, { action: "START" }, (response) => {
    if (chrome.runtime.lastError) {
      console.error(chrome.runtime.lastError);
      statusDiv.innerText = "Status: Connection error.";
      return;
    }

    if (response?.status === "started") {
      // Toggle UI button visibility
      startBtn.style.display = 'none';
      stopBtn.style.display = 'block';
      statusDiv.innerText = "Status: Capturing frames...";
    } else {
      statusDiv.innerText = "Status: Failed to find video.";
    }
  });
});

// When the user clicks "Stop & Generate"
stopBtn.addEventListener('click', async () => {
  statusDiv.innerText = "Status: Finalizing presentation...";
  
  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab) return;

  // Send the "STOP" action message to the engine running on the page
  chrome.tabs.sendMessage(tab.id, { action: "STOP" }, (response) => {
    if (response?.status === "stopped") {
      // Toggle UI buttons back to default state
      stopBtn.style.display = 'none';
      startBtn.style.display = 'block';
      statusDiv.innerText = "Status: Complete! Check backend folder.";
    }
  });
});


// --- 2. THE CAPTURE ENGINE (RUNS IN THE WEBPAGE INJECTED CONTEXT) ---
function initializeCaptureEngine() {
  // Prevent duplicate event listener injection if button clicked multiple times
  if (window.hasCaptureEngineInit) return;
  window.hasCaptureEngineInit = true;

  // Global references attached to the window object so they survive across popup closures
  window.frameIntervalId = null;

  console.log("PPT Capture Engine successfully loaded into webpage.");

  // Set up the listener to receive instructions (START / STOP) from popup.js
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    
    if (request.action === "START") {
      const video = document.querySelector('video');
      
      if (!video) {
        console.error("No HTML5 video element discovered on this active webpage tab.");
        sendResponse({ status: "failed" });
        return;
      }

      console.log("Video detected! Starting snapshot processing loops...");

      // A. Periodically snapshot frames every 5000 milliseconds (5 seconds)
      window.frameIntervalId = setInterval(() => {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        
        // Compress canvas visual to JPEG data stream
        canvas.toBlob((blob) => {
          if (!blob) return;

          const formData = new FormData();
          formData.append('frame', blob, `frame_${Date.now()}.jpg`);
          formData.append('timestamp', video.currentTime);

          // Route image packet to local FastAPI instance
          fetch('http://127.0.0.1:5000/upload-frame', { 
            method: 'POST', 
            body: formData 
          }).catch(err => console.error("FastAPI backend network error:", err));

        }, 'image/jpeg', 0.7); // 70% quality compression to optimize payload size
      }, 5000);

      // B. Extract Native Transcript right at start if subtitles are populated on page DOM
      let textSegments = document.querySelectorAll('.ytp-caption-segment, track');
      if (textSegments.length > 0) {
        const fullText = Array.from(textSegments).map(el => el.innerText || el.label).join(" ");
        const formData = new FormData();
        formData.append('text_content', fullText);
        
        fetch('http://127.0.0.1:5000/submit-transcript', { 
          method: 'POST', 
          body: formData 
        }).catch(err => console.error("Failed to forward tracked transcript:", err));
      } else {
        console.log("No visible native text track found. Ready for audio pipeline execution.");
      }

      sendResponse({ status: "started" });
    }

    if (request.action === "STOP") {
      // Clear the interval timeline processing loop
      if (window.frameIntervalId) {
        clearInterval(window.frameIntervalId);
        window.frameIntervalId = null;
        console.log("Snapshot processing loops cleanly halted.");
      }

      // Instruct FastAPI to trigger Ollama filter checks and generate the PPTX
      fetch('http://127.0.0.1:5000/finalize-ppt', { 
        method: 'POST' 
      })
      .then(res => res.json())
      .then(data => console.log("FastAPI compile sequence triggered:", data))
      .catch(err => console.error("Error finalizing PPT with backend:", err));

      sendResponse({ status: "stopped" });
    }
    
    return true; // Keeps async message handshake alive
  });
}