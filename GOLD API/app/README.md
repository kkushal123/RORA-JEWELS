# Rora Jewels – AI-Powered Jewellery Storefront

Rora Jewels is a responsive jewellery shopping website developed as part of our VTU 5th Semester Entrepreneurship Project.

The project combines a modern jewellery storefront with a virtual try-on experience and a dynamic gold pricing calculator. It allows users to explore jewellery designs, preview how selected pieces look using a photo or camera, and estimate jewellery prices based on current gold rates.

## Features

### 1. Jewellery Storefront
- Responsive design for desktop and mobile devices.
- Browse jewellery across Silver, Gold and Diamond categories.
- Search and filter products.
- Save favourite designs.
- Product cards with images and estimated prices.
- Clean and user-friendly shopping interface.

### 2. Virtual Jewellery Try-On
- Preview jewellery using a photo or live camera view.
- Supports earrings, necklaces, rings and bangles.
- Uses MediaPipe Face, Hand and Pose Landmarkers to identify facial and body positions.
- Automatically adjusts jewellery placement, size and rotation based on detected landmarks.
- Individual placement controls for adjusting size and height.
- Supports saving the final preview image.
- Includes image processing to improve jewellery cut-outs and positioning.

The try-on feature uses 2D jewellery overlays positioned using detected landmarks. It is a visual preview rather than a fully calibrated 3D fitting system.

### 3. Dynamic Gold and Silver Pricing
- Fetches live gold and silver spot prices through Gold API.
- Automatically refreshes prices every 30 seconds.
- Supports 24K, 22K and 18K gold calculations.
- Includes a manual gold-rate update option.
- Saves rate settings locally using SQLite.
- Uses fallback rates when the live pricing service is unavailable.

### 4. Jewellery Price Calculator

The calculator provides a detailed price estimate based on:
- Gold weight.
- Gold purity.
- Gold value.
- Wastage charges.
- Making charges.
- GST.

**Pricing calculation:**

```text
Gold Value = Weight × Purity Rate

Wastage = Gold Value × Wastage Percentage

Making Charges = Weight × Making Charge per Gram

Estimated Total =
(Gold Value + Wastage + Making Charges) × (1 + GST)
```

All calculations are indicative estimates and can be adjusted using the project's pricing settings.

### 5. Backend and Database
- FastAPI backend with REST API endpoints.
- SQLite database for storing rate settings and customer enquiries.
- Contact and newsletter enquiry form.
- Image proxy with basic URL and file-size restrictions.
- Separate frontend and backend components.

## Technologies Used

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Python, FastAPI |
| Database | SQLite |
| Virtual Try-On | MediaPipe, HTML Canvas |
| Live Pricing | Gold API |
| Product Images | Unsplash and external image assets |
| Development | VS Code, Git |

## Project Structure

```text
rora-jewels/
│
├── main.py
├── requirements.txt
├── README.md
├── .gitignore
│
├── run_windows.bat
├── run_windows.ps1
├── run_mac_linux.sh
│
└── static/
    ├── brand/
    ├── products/
    ├── index.html
    ├── app.js
    ├── tryon.js
    ├── styles.css
    ├── rates.css
    └── media.css
```

The SQLite database is created automatically when the application runs for the first time.

## Getting Started

Follow these steps to run the project on your local machine.

### Prerequisites

Make sure you have:
- Python 3.10 or newer.
- Git (optional, for cloning the repository).
- An internet connection for live pricing, product images and MediaPipe resources.

### 1. Clone the Repository

```bash
git clone https://github.com/YOUR_USERNAME/rora-jewels-virtual-tryon.git
```

### 2. Open the Project Folder

```bash
cd rora-jewels-virtual-tryon
```

### 3. Run the Application on Windows

You can start the project using the provided Windows launcher:

```bash
run_windows.bat
```

Alternatively, create a virtual environment manually:

```bash
python -m venv .venv
```

Activate it:

```bash
.venv\Scripts\activate
```

Install the required packages:

```bash
pip install -r requirements.txt
```

Start the server:

```bash
uvicorn main:app --host 127.0.0.1 --port 8010
```

### 4. Open the Website

Once the server starts, open:

**http://127.0.0.1:8010**

Keep the terminal running while using the application. Press `Ctrl + C` to stop the server.

### Running on macOS and Linux

Make the launcher executable:

```bash
chmod +x run_mac_linux.sh
```

Run it:

```bash
./run_mac_linux.sh
```

Then open http://127.0.0.1:8010 in your browser.

## Live Pricing Details

The application retrieves gold and silver spot prices using the following endpoints:

- Gold: `https://api.gold-api.com/price/XAU/INR`
- Silver: `https://api.gold-api.com/price/XAG/INR`

The received prices are converted from troy ounces to INR per gram. An adjustable retail premium is applied to calculate indicative retail gold rates.

The default retail premium is 18.2%.

You can change it using the environment variable:

```text
AURELIA_RETAIL_PREMIUM_PCT=18.2
```

The application also includes fallback sample rates:
- 22K Gold: ₹11,510 per gram.
- Silver: ₹150 per gram.

These are demonstration values, not guaranteed current market prices or actual jeweller quotations.

## Virtual Try-On Notes

The virtual try-on feature uses MediaPipe landmarks and Canvas-based image processing to position jewellery overlays.

For better results:
- Use clear, well-lit photographs.
- Keep your face, hands and jewellery placement areas visible.
- Use product images with a plain or neutral background.
- Prefer clean product images over lifestyle photographs.

Product-specific try-on images can be configured through the `tryon_image` property in `main.py`.

The first use may require downloading MediaPipe runtime files and models from external sources.

User photos are processed in the browser and are not stored in the application's SQLite database.

## Database and Reset

The application automatically creates its SQLite database at:

```text
data/aurelia.db
```

It stores local pricing settings and submitted customer enquiries.

To reset the demo data:

1. Stop the application.
2. Delete `data/aurelia.db`.
3. Start the application again.

A fresh database with the default settings will be created.

## API Endpoints

The FastAPI backend provides the following endpoints:

| Endpoint | Purpose |
|---|---|
| `/api/catalog` | Retrieve jewellery products |
| `/api/rates` | Retrieve stored pricing rates |
| `/api/rates/live` | Fetch live market rates |
| `/api/estimate` | Calculate jewellery price estimates |
| `/api/enquiries` | Submit customer enquiries |
| `/api/image-proxy` | Retrieve permitted external product images |

## External Resources

This project uses external resources for product images, jewellery overlays, fonts and live pricing.

- [Gold API](https://gold-api.com/docs) – Live gold and silver prices.
- [Unsplash](https://unsplash.com/) – Product and jewellery photography.
- [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/guide) – Face, hand and pose landmark detection.
- [Google Fonts](https://fonts.google.com/) – Web fonts.
- [PNGEgg](https://www.pngegg.com/) – Jewellery overlay assets.
- [PNGAAA](https://www.pngaaa.com/) – Jewellery overlay assets.
- [TOPpng](https://toppng.com/) – Jewellery overlay assets.
- [PNGWing](https://www.pngwing.com/) – Jewellery overlay assets.

External resources require an internet connection. Please check the respective providers' licensing and usage terms before redistributing their assets.

## Project Information

**Project:** Rora Jewels  
**Academic Context:** VTU 5th Semester – Entrepreneurship Project  
**Domain:** Jewellery E-Commerce and Virtual Try-On  
**Backend:** FastAPI  
**Database:** SQLite

---

*Developed as an academic project exploring how virtual try-on technology and dynamic pricing can improve the online jewellery shopping experience.*