import os
import re
import io
import shutil
import imageio_ffmpeg
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from youtube_transcript_api import YouTubeTranscriptApi
from pptx import Presentation
from pptx.util import Inches
from pydantic import BaseModel
from google import genai
from google.genai import types
from faster_whisper import WhisperModel

# Resolve and link static ffmpeg binary for Whisper
try:
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    ffmpeg_dir = os.path.dirname(ffmpeg_exe)
    target_ffmpeg = os.path.join(ffmpeg_dir, "ffmpeg.exe")
    if not os.path.exists(target_ffmpeg):
        shutil.copy2(ffmpeg_exe, target_ffmpeg)
    os.environ["PATH"] += os.pathsep + ffmpeg_dir
    print(f"FFmpeg path successfully linked: {ffmpeg_dir}")
except Exception as e:
    print(f"Warning: Failed to auto-configure ffmpeg: {e}")
from dotenv import load_dotenv
load_dotenv() 
app = FastAPI(title="Universal Video to PPT Core Server")

#  1. CROSS-ORIGIN BROKER CONFIGURATION (Bypasses Sandbox Security Barriers) ---
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Shared Local Directory
UPLOAD_FOLDER = 'captured_media'
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
TRANSCRIPT_FOLDER='../transcripts'
os.makedirs(TRANSCRIPT_FOLDER, exist_ok=True)
AUDIO_FOLDER = 'captured_audio'
os.makedirs(AUDIO_FOLDER, exist_ok=True)
FRAME_FOLDER = 'captured_frames'
os.makedirs(FRAME_FOLDER, exist_ok=True)

model_name="Systran/faster-distil-whisper-large-v3"
#  2. ENGINE INITS: LOCAL LIGHTWEIGHT WHISPER & GEMINI CLOUD CLIENT ---
print("Initializing local CPU/GPU speech-to-text architecture (Whisper)...")
try:
    # Using the int8 quantized tiny layout to maximize computing speed on CUDA
    whisper_model = WhisperModel(model_name, device="cuda", compute_type="int8")
    print("Whisper Engine Status: Online (CUDA Mode)")
except Exception as e:
    print(f"CUDA Whisper initialization failed ({e}). Falling back to CPU mode...")
    whisper_model = WhisperModel(model_name, device="cpu", compute_type="int8")
    print("Whisper Engine Status: Online (CPU Mode)")

# Secure reference to Gemini Client using the provided production token
client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

#  3. PYDANTIC SCHEMAS FOR FORCED STRUCTURED JSON LLM RESPONSES ---
class Slide(BaseModel):
    title: str
    bullet_points: list[str]
    timestamp: float

class PresentationOutline(BaseModel):
    slides: list[Slide]


#  4. HELPER METHOD: YOUTUBE TRACK EXTRACTOR 
def get_youtube_id(url: str):
    pattern = r'(?:v=|\/shorts\/|embed\/|youtu\.be\/)([a-zA-Z0-9_-]{11})'
    match = re.search(pattern, url)
    return match.group(1) if match else None


# Helper function to find closest frame
def find_closest_frame(target_time: float):
    if not os.path.exists(FRAME_FOLDER):
        return None
    files = os.listdir(FRAME_FOLDER)
    frame_files = []
    for f in files:
        # Match frame_at_<timestamp>s.jpg
        match = re.match(r"frame_at_([\d\.]+)s\.jpg", f)
        if match:
            frame_files.append((float(match.group(1)), f))
    if not frame_files:
        return None
    # Find the frame with the minimum absolute difference in timestamp
    closest_frame = min(frame_files, key=lambda x: abs(x[0] - target_time))
    return os.path.join(FRAME_FOLDER, closest_frame[1])


#  5. ENDPOINT: APP INITIALIZATION HANDSHAKE
@app.post("/start-session")
async def start_session(video_url: str = Form(...)):
    print(f"\n--- Initializing Session for: {video_url} ---")
    
    # Check if a transcript text file left over from a previous session exists and clear it cleanly
    stale_transcript = os.path.join(TRANSCRIPT_FOLDER, "transcript.txt")
    if os.path.exists(stale_transcript):
        os.remove(stale_transcript)
        
    # Clear stale frames
    if os.path.exists(FRAME_FOLDER):
        for f in os.listdir(FRAME_FOLDER):
            file_path = os.path.join(FRAME_FOLDER, f)
            try:
                if os.path.isfile(file_path):
                    os.remove(file_path)
            except Exception as e:
                print(f"Error clearing stale frame {file_path}: {e}")
                
    # Clear stale audio
    audio_path = os.path.join(AUDIO_FOLDER, "captured_audio.webm")
    if os.path.exists(audio_path):
        try:
            os.remove(audio_path)
        except Exception as e:
            print(f"Error clearing stale audio {audio_path}: {e}")
            
    video_id = get_youtube_id(video_url)
    
    if video_id:
        try:
            print(f"YouTube Video ID discovered: {video_id}. Pinging server database tracks...")
            api_instance = YouTubeTranscriptApi()
            srt = api_instance.fetch(video_id, languages=['en', 'en-US'])
            
            # Extract content from modern class object elements safely, preserving timestamps
            text_snippets = []
            for chunk in srt:
                text = chunk.get('text', '') if isinstance(chunk, dict) else (chunk.text if hasattr(chunk, 'text') else '')
                start = chunk.get('start', 0.0) if isinstance(chunk, dict) else (chunk.start if hasattr(chunk, 'start') else 0.0)
                text_snippets.append(f"[{start:.2f}] {text}")
            full_text = "\n".join(text_snippets)
            
            with open(stale_transcript, "w", encoding="utf-8") as f:
                f.write(full_text)
                
            print(" Success: Full native transcript retrieved and cached locally!")
            return {"status": "transcript_saved", "method": "api"}
        except Exception as e:
            print(f" Direct fetch unavailable ({e}). Re-routing tracking matrices.")
            
    print("Web conference channel or alternate portal active. Preparing tab capture parameters.")
    return {"status": "fallback_to_audio", "method": "none"}


# 6. ENDPOINT: HARDWARE VIDEO CANVAS GRABBER LOOP 
@app.post("/upload-frame")
async def upload_frame(frame: UploadFile = File(...), timestamp: str = Form("unknown")):
    contents = await frame.read()
    try:
        filename = f"frame_at_{float(timestamp):.2f}s.jpg" if timestamp != 'unknown' else frame.filename
    except ValueError:
        filename = frame.filename
        os.makedirs(FRAME_FOLDER, exist_ok=True)
    with open(os.path.join(FRAME_FOLDER, filename), "wb") as f:
        f.write(contents)
    return {"status": "Frame saved"}


#  7. ENDPOINT: WEB CONFERENCE SOUND MIXER FALLBACK DECODER (Whisper Layer) 
@app.post("/process-audio")
async def process_audio(audio: UploadFile = File(...)):
    global whisper_model
    print("\n--- Audio Data Package Intercepted! Activating Acoustic Core Processing ---")
    audio_path = os.path.join(AUDIO_FOLDER, "captured_audio.webm")
    
    try:
        audio_contents = await audio.read()
        with open(audio_path, "wb") as f:
            f.write(audio_contents)
        print(" Binary audio wave stream saved. Parsing matrix blocks...")
        
        # Execute transcript processing locally, handling potential runtime GPU library load issues gracefully
        text_snippets = []
        try:
            segments, info = whisper_model.transcribe(audio_path, beam_size=5)
            # Since segments is an iterator, loop explicitly to trigger execution
            for segment in segments:
                text_snippets.append(f"[{segment.start:.2f}] {segment.text}")
        except Exception as cuda_err:
            print(f" Whisper CUDA runtime execution failed: {str(cuda_err)}")
            print(" Dynamic Recovery: Re-initializing Whisper Engine on CPU...")
            whisper_model = WhisperModel(model_name, device="cpu", compute_type="int8")
            segments, info = whisper_model.transcribe(audio_path, beam_size=5)
            for segment in segments:
                text_snippets.append(f"[{segment.start:.2f}] {segment.text}")
                
        full_transcript = "\n".join(text_snippets)
        
        print(f" Transcription generated locally. Word trace volume size: {len(full_transcript)} characters.")
        
        transcript_path = os.path.join(TRANSCRIPT_FOLDER, "transcript.txt")
        with open(transcript_path, "w", encoding="utf-8") as f:
            f.write(full_transcript)
            
        return {"status": "audio_transcribed", "method": "local_whisper"}
    except Exception as e:
        print(f" Whisper Decoding Module crashed internally: {str(e)}")
        return {"status": "whisper_failed", "error": str(e)}


#  8. ENDPOINT: SUMMARY GENERATOR & PPTX COMPILE PIPELINE (Gemini API Layer) 
@app.post("/finalize-ppt")
async def finalize_ppt():
    print("\n--- Finalize Core Signal Received! Running Structuring AI ---")
    transcript_path = os.path.join(TRANSCRIPT_FOLDER, "transcript.txt")
    
    if not os.path.exists(transcript_path):
        print(" Error: Missing critical compilation component: transcript.txt is absent.")
        return {"error": "No processing text data discovered inside active storage folders."}
        
    with open(transcript_path, "r", encoding="utf-8") as f:
        transcript_text = f.read()

    try:
        print("Dispatching data block directly to Cloud Gemini API engines...")
        
        response = client.models.generate_content(
            model='gemini-3.1-flash-lite',
            contents=(
                f"Analyze the following meeting/video transcript text thoroughly. "
                f"The transcript contains timestamps in brackets like '[seconds] text' (e.g. '[12.50] welcome'). "
                f"Extract key structural insights, themes, and educational takeaways, "
                f"then condense them into an optimized presentation structure featuring exactly 10 slides. "
                f"For each slide, specify the most relevant timestamp (in seconds, as a float) from the transcript where that topic begins or is discussed. "
                f"Transcript source follows:\n\n{transcript_text[:12000]}"
            ),
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=PresentationOutline, # Enforces strict JSON matching structural data definitions
            ),
        )
        
        # Hydrate JSON back cleanly into validated Pydantic properties
        presentation_data = PresentationOutline.model_validate_json(response.text)
        print(" Cloud AI structural serialization successfully validated.")

    except Exception as e:
        print(f" Cloud Gemini Matrix Error encountered: {str(e)}")
        return {"error": f"API sequence aborted: {str(e)}"}

    #  PPT DOCUMENT LAYOUT ASSEMBLY 
    prs = Presentation()
    # Set to widescreen (16:9)
    prs.slide_width = Inches(13.33)
    prs.slide_height = Inches(7.5)
    
    for slide_data in presentation_data.slides:
        slide_layout = prs.slide_layouts[1] # standard Header + bullet frame node setup
        slide = prs.slides.add_slide(slide_layout)
        
        # Title Allocation
        slide.shapes.title.text = slide_data.title
        
        # Find matching frame image
        frame_path = find_closest_frame(slide_data.timestamp)
        
        body_shape = slide.placeholders[1]
        if frame_path and os.path.exists(frame_path):
            # Adjust text placeholder to left half
            body_shape.left = Inches(0.8)
            body_shape.width = Inches(5.5)
            body_shape.top = Inches(1.8)
            body_shape.height = Inches(4.8)
            
            # Insert image on the right half
            slide.shapes.add_picture(frame_path, Inches(6.8), Inches(1.8), Inches(5.7), Inches(4.8))
        
        # Content Object Framework Extraction
        tf = body_shape.text_frame
        tf.text = "" # Erase template layout values
        
        for i, bullet in enumerate(slide_data.bullet_points):
            if i == 0:
                tf.text = bullet
            else:
                p = tf.add_paragraph()
                p.text = bullet

    # Transmute the final presentation archive document structure into binary byte packets
    ppt_stream = io.BytesIO()
    prs.save(ppt_stream)
    ppt_stream.seek(0)
    
    print(" Presentation file payload compiled. Redirecting binary streams directly down to Chrome Extension link.")
    return StreamingResponse(
        ppt_stream,
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        headers={"Content-Disposition": "attachment; filename=meeting_summary.pptx"}
    )


# 9. LOCAL APPLICATION RUNTIME DECLARATION 
if __name__ == '__main__':
    import uvicorn
    uvicorn.run("app:app", host="127.0.0.1", port=5000, reload=True)