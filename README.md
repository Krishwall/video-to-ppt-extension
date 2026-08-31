# Universal Video to PPT

Universal Video to PPT is a Chrome Extension that automatically converts video and online meeting content into a PowerPoint presentation.

The extension captures relevant video frames and, when required, the audio from the active browser tab. The backend obtains an available transcript or uses Faster-Whisper for speech-to-text transcription. The transcript is then processed using Google's Gemini API to generate a structured summary, which is combined with captured video frames to create a PowerPoint presentation using `python-pptx`.

The generated presentation is automatically downloaded as a `.pptx` file.

## Tech Stack

* **Chrome Extension:** HTML, CSS, JavaScript, Manifest V3
* **Backend:** Python, FastAPI
* **Server:** Uvicorn
* **Speech-to-Text:** Faster-Whisper
* **LLM:** Google Gemini
* **Presentation Generation:** python-pptx
* **Transcript:** YouTube Transcript API

---

## Deployment

### 1. Clone the Repository

```bash
git clone https://github.com/Krishwall/video-to-ppt-extension
cd <repository-directory>
```

### 2. Set Up the Backend

Navigate to the backend directory:

```bash
cd backend
```

Create and activate a virtual environment:

```bash
python -m venv venv
```

#### Windows

```bash
venv\Scripts\activate
```

#### Linux/macOS

```bash
source venv/bin/activate
```

### 3. Install Dependencies

Install the required Python packages:

```bash
pip install -r requirements.txt
```

If a `requirements.txt` file is not provided, install the required dependencies manually:

```bash
pip install fastapi uvicorn python-pptx pydantic python-dotenv imageio-ffmpeg youtube-transcript-api google-genai faster-whisper
```

### 4. Configure the Gemini API Key

Create a `.env` file in the backend directory:

```env
GEMINI_API_KEY=your_gemini_api_key
```

Replace `your_gemini_api_key` with a valid Google Gemini API key.

---

## Running the Backend

From the backend directory, start the FastAPI application using Uvicorn:

```bash
uvicorn app:app --host 127.0.0.1 --port 5000
```

The backend will be available at:

```text
http://127.0.0.1:5000
```

FastAPI's interactive API documentation can be accessed at:

```text
http://127.0.0.1:5000/docs
```

Keep this terminal running while using the Chrome Extension.

---

## Installing the Chrome Extension

1. Open Google Chrome.
2. Navigate to:

```text
chrome://extensions/
```

3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the directory containing `manifest.json`.
6. The **Universal Video to PPT Core** extension will be added to Chrome.
7. Pin the extension to the browser toolbar for easy access.

---

## Using the Extension

### 1. Open the Video or Meeting

Open the video or online meeting that you want to convert into a presentation.

The extension can be used with browser-based video content and meeting platforms such as YouTube, Google Meet, Zoom, and Microsoft Teams, depending on the content and browser permissions.

### 2. Start Capturing

Click the extension icon and select:

```text
Start Capturing
```

The extension will begin capturing relevant video frames. If an existing transcript is unavailable, it will also capture the tab audio for speech-to-text processing.

### 3. Stop and Generate

When the video or meeting is finished, open the extension and click:

```text
Stop & Generate
```

The backend will process the captured content and generate the PowerPoint presentation.

### 4. Get the Presentation

Once processing is complete, the generated `.pptx` file will be downloaded through Chrome.

---

## Backend Configuration

The Chrome Extension expects the backend to be running at:

```text
http://127.0.0.1:5000
```

The main backend endpoints are:

```text
POST /start-session
POST /upload-frame
POST /process-audio
POST /finalize-ppt
```

If the backend is running on a different host or port, update the corresponding backend URL in the extension JavaScript files.

---

## Notes

* The backend must be running before starting the extension.
* A Gemini API key is required for AI-based presentation generation.
* Faster-Whisper may require significant system resources during audio transcription.
* A CUDA-enabled GPU can be used for faster Whisper inference when available. The application can fall back to CPU processing.
* The extension requires the appropriate Chrome permissions for tab capture, scripting, downloads, and offscreen processing.

---

## Output

The final output is a PowerPoint presentation:

```text
Presentation_<timestamp>.pptx
```

The presentation contains AI-generated slide titles and bullet points along with relevant frames captured from the source video.

---

## Quick Start

For users who already have Python installed:

```bash
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
```

Create `.env`:

```env
GEMINI_API_KEY=your_gemini_api_key
```

Start the backend:

```bash
uvicorn app:app --host 127.0.0.1 --port 5000
```

Then load the extension through:

```text
chrome://extensions/
```

Enable **Developer mode → Load unpacked**, select the extension folder, open a video or meeting, and click **Start Capturing**.
