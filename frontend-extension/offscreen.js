let mediaRecorder = null;
let audioChunks = [];

chrome.runtime.onMessage.addListener(async (request, sender, sendResponse) => {
  if (request.action === "START_RECORDING") {
    audioChunks = [];
    
    // Get the persistent background stream ID from the message
    navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: request.streamId
        }
      },
      video: false
    }).then((stream) => {
      // Keep audio playing for you out loud
      const audioContext = new AudioContext();
      const source = audioContext.createMediaStreamSource(stream);
      source.connect(audioContext.destination);

      // Initialize the safe background recorder
      mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
      
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunks.push(e.data);
      };

      mediaRecorder.onerror = (event) => {
        console.error("MediaRecorder error:", event.error);
        chrome.runtime.sendMessage({
          action: "OFFSCREEN_CAPTURE_FAILED",
          error: `MediaRecorder error: ${event.error?.message || 'Unknown recording error'}`
        });
      };

      mediaRecorder.start();
      console.log("Recording is completely safe inside the offscreen document!");
    }).catch((err) => {
      console.error("Offscreen getUserMedia failed:", err);
      // Report the failure back to background so it can surface the error
      chrome.runtime.sendMessage({
        action: "OFFSCREEN_CAPTURE_FAILED",
        error: `Tab audio capture failed: ${err.message || err}`
      });
    });
    
    sendResponse({ status: "recording" });
  }

  if (request.action === "STOP_RECORDING") {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
        
        // Convert to base64 to pass it back to background worker safely
        const reader = new FileReader();
        reader.onloadend = function() {
          chrome.runtime.sendMessage({
            action: "OFFSCREEN_AUDIO_READY",
            dataUrl: reader.result
          });
        };
        reader.readAsDataURL(audioBlob);
      };
      mediaRecorder.stop();
    } else {
      // No active recorder — notify background so it can still finalize (transcript-only path)
      chrome.runtime.sendMessage({
        action: "OFFSCREEN_CAPTURE_FAILED",
        error: "No active audio recording was found to stop."
      });
    }
    sendResponse({ status: "stopped" });
  }
  return true;
});