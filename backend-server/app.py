import os
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from faster_whisper import WhisperModel

app = FastAPI(title="Local Video PPT Core")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Setup directories
UPLOAD_FOLDER = 'captured_media'
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# Initialize Local Whisper (Loads into GPU if available, else CPU)
print("Loading local Whisper model...")
whisper_model = WhisperModel("small", device="cpu", compute_type="int8") 
print("Whisper ready!")

@app.post("/upload-frame")
async def upload_frame(frame: UploadFile = File(...), timestamp: str = Form("unknown")):
    contents = await frame.read()
    filename = f"frame_at_{float(timestamp):.2f}s.jpg" if timestamp != 'unknown' else frame.filename
    with open(os.path.join(UPLOAD_FOLDER, filename), "wb") as f:
        f.write(contents)
    return {"status": "Frame saved"}

@app.post("/submit-transcript")
async def submit_transcript(text_content: str = Form(...)):
    """ Endpoint for when the extension successfully scrapes an existing text track """
    print("\n--- Received Native Video Transcript ---")
    print(text_content[:500] + "...") # Preview the text
    
    # Save the text locally for PPT assembly
    with open(os.path.join(UPLOAD_FOLDER, "transcript.txt"), "w", encoding="utf-8") as f:
        f.write(text_content)
        
    return {"status": "Native transcript saved successfully"}

@app.post("/process-audio")
async def process_audio(audio: UploadFile = File(...)):
    """ Fallback endpoint if no transcript is found; transcribes the tab's recorded audio """
    print("\n--- Received Audio Stream (No Native Transcript Found) ---")
    audio_path = os.path.join(UPLOAD_FOLDER, "captured_audio.webm")
    
    # Save the webm audio chunk from Chrome
    with open(audio_path, "wb") as f:
        f.write(await audio.read())
        
    print("Transcribing audio locally using Faster-Whisper...")
    segments, info = whisper_model.transcribe(audio_path, beam_size=5)
    
    full_transcript = " ".join([segment.text for segment in segments])
    print(f"Transcription Complete! Preview: {full_transcript[:500]}...")
    
    with open(os.path.join(UPLOAD_FOLDER, "transcript.txt"), "w", encoding="utf-8") as f:
        f.write(full_transcript)
        
    return {"status": "Audio transcribed successfully", "length": len(full_transcript)}

@app.post("/finalize-ppt")
async def finalize_ppt():
    print("\n--- Stop signal received! Starting PPT compilation loop ---")
    # This is where your Ollama filtering and PPTX stitching logic will be executed next
    return {"status": "Compilation triggered", "message": "Ready for slide build engine"}
if __name__ == '__main__':
    import uvicorn
    uvicorn.run("app:app", host="127.0.0.1", port=5000, reload=True)