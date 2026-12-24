/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Names of the tags in the maker notes of Exif metadata, and how to recognize each kind of maker
// note. Camera makers don't document these. Some tags have a different meaning in certain models.

const MAKER_FUJI_TAGS = {
    0x0: "Maker note version", 0x10: "Internal serial number", 0x1000: "Quality", 0x1001: "Sharpness", 0x1002: "White balance", 0x1003: "Color saturation",
    0x1004: "Tone (contrast)", 0x1005: "Color temperature", 0x1006: "Contrast", 0x100A: "White balance fine-tuning", 0x100B: "Noise reduction",
    0x100E: "Noise reduction", 0x100F: "Clarity", 0x1010: "Flash mode", 0x1011: "Flash exposure compensation", 0x1020: "Macro", 0x1021: "Focus mode",
    0x1022: "Autofocus mode", 0x1023: "Focus point", 0x102B: "Priority settings", 0x102D: "Focus settings", 0x102E: "Continuous autofocus settings",
    0x1030: "Slow sync", 0x1031: "Picture mode", 0x1032: "Exposure count", 0x1033: "EXR auto", 0x1034: "EXR mode", 0x1037: "Multiple exposure",
    0x1040: "Shadow tone", 0x1041: "Highlight tone", 0x1044: "Digital zoom", 0x1045: "Lens modulation optimizer", 0x1047: "Grain effect roughness",
    0x1048: "Color chrome effect", 0x1049: "Monochrome warm or cool adjustment", 0x104A: "Smooth skin effect", 0x104B: "Monochrome magenta or green adjustment",
    0x104C: "Grain effect size", 0x104D: "Crop mode", 0x104E: "Color chrome effect, blue", 0x1050: "Shutter type", 0x1051: "Cropped", 0x1052: "Crop position",
    0x1053: "Crop size", 0x1100: "Auto bracketing", 0x1101: "Sequence number", 0x1102: "White balance bracketing", 0x1103: "Drive settings",
    0x1105: "Pixel shift shots", 0x1106: "Pixel shift offset", 0x1150: "Composite image mode", 0x1151: "Composite image count 1",
    0x1152: "Composite image count 2", 0x1153: "Panorama angle", 0x1154: "Panorama direction", 0x1201: "Advanced filter", 0x1210: "Color mode",
    0x1300: "Blur warning", 0x1301: "Focus warning", 0x1302: "Auto exposure warning", 0x1304: "Image size (GE cameras)", 0x1400: "Dynamic range",
    0x1401: "Film mode", 0x1402: "Dynamic range setting", 0x1403: "Development dynamic range", 0x1404: "Minimum focal length", 0x1405: "Maximum focal length",
    0x1406: "Max aperture at min focal", 0x1407: "Max aperture at max focal", 0x140B: "Auto dynamic range", 0x1422: "Image stabilization",
    0x1425: "Scene recognition", 0x1431: "Rating", 0x1436: "Image generation", 0x1438: "Image count", 0x1443: "Dynamic range priority",
    0x1444: "Dynamic range priority, auto", 0x1445: "Dynamic range priority, fixed", 0x1446: "Flicker reduction", 0x1447: "Model code", 0x1448: "Model code 2",
    0x144A: "White balance, red", 0x144B: "White balance, green", 0x144C: "White balance, blue", 0x144D: "Roll angle", 0x3803: "Video recording mode",
    0x3804: "Peripheral lighting correction", 0x3806: "Video compression", 0x3820: "Frame rate", 0x3821: "Frame width", 0x3822: "Frame height",
    0x3824: "High-speed recording", 0x4005: "Selected face element", 0x4100: "Faces detected", 0x4103: "Face positions", 0x4200: "Number of face elements",
    0x4201: "Face element types", 0x4203: "Face element positions", 0x4282: "Face recognition info", 0x8000: "File source", 0x8002: "Order number",
    0x8003: "Frame number", 0xB211: "Parallax"
};

const MAKER_NIKON_TAGS = {
    0x1: "Maker note version", 0x2: "ISO speed used", 0x3: "Color mode", 0x4: "Quality", 0x5: "White balance", 0x6: "Sharpening", 0x7: "Focus mode",
    0x8: "Flash setting", 0x9: "Auto flash mode", 0xB: "White balance bias", 0xC: "White balance coefficients", 0xD: "Program shift",
    0xE: "Exposure difference", 0xF: "ISO selection", 0x10: "Data dump", 0x11: "Preview IFD", 0x12: "Flash compensation", 0x13: "ISO speed requested",
    0x14: "Color balance A", 0x16: "Photo corner coordinates", 0x17: "External flash exposure compensation", 0x18: "Flash bracket compensation applied",
    0x19: "Exposure bracket value", 0x1A: "Image processing", 0x1B: "High-speed crop", 0x1C: "Exposure tuning", 0x1D: "Serial number", 0x1E: "Color space",
    0x1F: "Vibration reduction info", 0x20: "Image authentication", 0x21: "Face detection", 0x22: "Active D-Lighting", 0x23: "Picture control data",
    0x24: "World time", 0x25: "ISO info", 0x2A: "Vignette control", 0x2B: "Distortion info", 0x34: "Shutter mode", 0x35: "HDR info",
    0x37: "Mechanical shutter count", 0x39: "Location info", 0x3D: "Black level", 0x3E: "Raw image size", 0x3F: "White balance fine-tuning",
    0x44: "JPEG compression", 0x45: "Crop area", 0x4E: "Nikon settings", 0x4F: "Color temperature, auto", 0x80: "Image adjustment", 0x81: "Tone compensation",
    0x82: "Auxiliary lens", 0x83: "Lens type", 0x84: "Lens info", 0x85: "Manual focus distance", 0x86: "Digital zoom factor", 0x87: "Flash used",
    0x88: "Autofocus area", 0x89: "Bracketing and shooting mode", 0x8B: "Lens F-stops", 0x8C: "Contrast curve", 0x8D: "Color hue", 0x8F: "Scene mode",
    0x90: "Light source", 0x91: "Shot info", 0x92: "Hue adjustment", 0x93: "NEF compression", 0x94: "Saturation adjustment", 0x95: "Noise reduction",
    0x96: "NEF linearization table", 0x97: "Color balance", 0x98: "Lens data", 0x99: "Raw image center", 0x9A: "Sensor pixel size", 0x9C: "Scene assist",
    0x9D: "Date stamp mode", 0x9E: "Retouch history", 0xA0: "Serial number", 0xA2: "Image data size", 0xA5: "Image count", 0xA6: "Deleted image count",
    0xA7: "Shutter count", 0xA8: "Flash info", 0xA9: "Image optimization", 0xAA: "Saturation", 0xAB: "Vari-Program", 0xAC: "Image stabilization",
    0xAD: "Autofocus response", 0xB0: "Multiple exposure", 0xB1: "High ISO noise reduction", 0xB3: "Toning effect", 0xB6: "Power-up time",
    0xB7: "Autofocus info 2", 0xB8: "File info", 0xB9: "Autofocus fine-tuning", 0xBB: "Retouch info", 0xBD: "Picture control data",
    0xBF: "Silent photography", 0xC3: "Barometer info", 0xE00: "PrintIM data", 0xE01: "Nikon Capture data", 0xE09: "Nikon Capture version",
    0xE0E: "Nikon Capture offsets", 0xE10: "Nikon Scan IFD", 0xE13: "Nikon Capture edit versions", 0xE1D: "Nikon ICC profile", 0xE1E: "Nikon Capture output",
    0xE22: "NEF bit depth"
};

// Early Coolpix cameras
const MAKER_NIKON1_TAGS = {
    0x3: "Quality", 0x4: "Color mode", 0x5: "Image adjustment", 0x6: "CCD sensitivity", 0x7: "White balance", 0x8: "Focus", 0xA: "Digital zoom", 0xB: "Converter"
};

const MAKER_CANON_TAGS = {
    0x1: "Camera settings", 0x2: "Focal length", 0x3: "Flash info", 0x4: "Shot info", 0x5: "Panorama", 0x6: "Image type", 0x7: "Firmware version",
    0x8: "File number", 0x9: "Owner name", 0xC: "Serial number", 0xD: "Camera info", 0xE: "File length", 0xF: "Custom functions", 0x10: "Model ID",
    0x11: "Movie info", 0x12: "Autofocus info", 0x13: "Thumbnail image valid area", 0x15: "Serial number format", 0x1A: "Super macro", 0x1C: "Date stamp mode",
    0x1D: "My Colors", 0x1E: "Firmware revision", 0x23: "Categories", 0x24: "Face detection 1", 0x25: "Face detection 2", 0x26: "Autofocus info 2",
    0x27: "Contrast info", 0x28: "Image unique ID", 0x29: "White balance info", 0x2F: "Face detection 3", 0x31: "Smart auto scene", 0x35: "Time info",
    0x38: "Battery type", 0x3C: "Autofocus info 3", 0x81: "Raw data offset", 0x82: "Raw data length", 0x83: "Original decision data offset",
    0x90: "Custom functions", 0x91: "Personal functions", 0x92: "Personal function values", 0x93: "File info", 0x94: "Autofocus points in focus",
    0x95: "Lens model", 0x96: "Internal serial number", 0x97: "Dust removal data", 0x98: "Crop info", 0x99: "Custom functions 2", 0x9A: "Aspect info",
    0xA0: "Processing info", 0xA1: "Tone curve table", 0xA2: "Sharpness table", 0xA3: "Sharpness frequency table", 0xA4: "White balance table",
    0xA9: "Color balance", 0xAA: "Measured color", 0xAE: "Color temperature", 0xB0: "Flags", 0xB1: "Modified info", 0xB2: "Tone curve matching",
    0xB3: "White balance matching", 0xB4: "Color space", 0xB6: "Preview image info", 0xD0: "VRD offset", 0xE0: "Sensor info", 0x4001: "Color data",
    0x4002: "CRW parameters", 0x4003: "Color info", 0x4005: "Flavor", 0x4008: "User-defined picture styles", 0x4009: "Downloaded picture styles",
    0x4010: "Custom picture style file name", 0x4013: "Autofocus microadjustment", 0x4015: "Vignetting correction", 0x4016: "Vignetting correction 2",
    0x4018: "Lighting optimizer", 0x4019: "Lens info", 0x4020: "Ambience info", 0x4021: "Multiple exposure", 0x4024: "Filter info", 0x4025: "HDR info",
    0x4026: "Log info", 0x4027: "Firmware info", 0x4028: "Autofocus configuration", 0x402E: "Lens correction data 2", 0x4033: "Lens correction data 1",
    0x4035: "Lens correction data 3", 0x403F: "Raw burst mode roll", 0x4045: "Lens correction data 4", 0x4053: "Focus bracketing info", 0x4059: "Level info"
};

const MAKER_PANASONIC_TAGS = {
    0x1: "Image quality", 0x2: "Firmware version", 0x3: "White balance", 0x7: "Focus mode", 0xF: "Autofocus area mode", 0x1A: "Image stabilization",
    0x1C: "Macro mode", 0x1F: "Shooting mode", 0x20: "Audio", 0x21: "Data dump", 0x23: "White balance bias", 0x24: "Flash bias",
    0x25: "Internal serial number", 0x26: "Exif version", 0x27: "Video frame rate", 0x28: "Color effect", 0x29: "Time since power on", 0x2A: "Burst mode",
    0x2B: "Sequence number", 0x2C: "Contrast mode", 0x2D: "Noise reduction", 0x2E: "Self-timer", 0x30: "Rotation", 0x31: "Autofocus assist lamp",
    0x32: "Color mode", 0x33: "Baby or pet age", 0x34: "Optical zoom mode", 0x35: "Conversion lens", 0x36: "Travel day", 0x38: "Battery level",
    0x39: "Contrast", 0x3A: "World time location", 0x3B: "Text stamp", 0x3C: "Program ISO", 0x3D: "Advanced scene type", 0x3E: "Text stamp 2",
    0x3F: "Faces detected", 0x40: "Saturation", 0x41: "Sharpness", 0x42: "Film mode", 0x43: "JPEG quality", 0x44: "Color temperature",
    0x45: "Bracketing settings", 0x46: "White balance shift, amber/blue", 0x47: "White balance shift, green/magenta", 0x48: "Flash curtain",
    0x49: "Long exposure noise reduction", 0x4B: "Image width", 0x4C: "Image height", 0x4D: "Autofocus point position", 0x4E: "Face detection info",
    0x51: "Lens type", 0x52: "Lens serial number", 0x53: "Accessory type", 0x54: "Accessory serial number", 0x59: "Transform", 0x5D: "Intelligent exposure",
    0x60: "Lens firmware version", 0x61: "Face recognition info", 0x62: "Flash warning", 0x63: "Recognized face flags", 0x65: "Title", 0x66: "Baby name",
    0x67: "Location", 0x69: "Country", 0x6B: "State", 0x6D: "City", 0x6F: "Landmark", 0x70: "Intelligent resolution", 0x76: "Merged images",
    0x77: "Burst speed", 0x79: "Intelligent dynamic range", 0x7C: "Clear retouch", 0x80: "City 2", 0x86: "Barometer pressure", 0x89: "Photo style",
    0x8A: "Shading compensation", 0x8B: "White balance shift, intelligent auto", 0x8C: "Accelerometer Z", 0x8D: "Accelerometer X", 0x8E: "Accelerometer Y",
    0x8F: "Camera orientation", 0x90: "Roll angle", 0x91: "Pitch angle", 0x92: "White balance shift, creative control", 0x93: "Sweep panorama direction",
    0x94: "Sweep panorama field of view", 0x96: "Timer recording", 0x9D: "Internal ND filter", 0x9E: "HDR", 0x9F: "Shutter type", 0xA1: "Filter effect",
    0xA3: "Clear retouch value", 0xA7: "Output lookup table", 0xAB: "Touch autoexposure", 0xAC: "Monochrome filter effect", 0xAD: "Highlight and shadow",
    0xAF: "Time stamp", 0xB3: "Video burst resolution", 0xB4: "Multiple exposure", 0xB9: "Red-eye removal", 0xBB: "Video burst mode",
    0xBC: "Diffraction correction", 0xBD: "Focus bracketing", 0xBE: "Long exposure noise reduction used", 0xBF: "Post-focus merging", 0xC1: "Video pre-burst",
    0xC4: "Lens type, make", 0xC5: "Lens type, model", 0xCA: "Sensor type", 0xD1: "ISO speed", 0xD2: "Monochrome grain effect", 0xD4: "Hybrid log-gamma",
    0xD6: "Noise reduction strength", 0xDE: "Autofocus area size", 0xE4: "Lens type, model", 0xE8: "Minimum ISO speed", 0xE9: "Autofocus subject detection",
    0xEE: "Dynamic range boost", 0xF1: "Lookup table 1 name", 0xF3: "Lookup table 1 opacity", 0xF4: "Lookup table 2 name", 0xF5: "Lookup table 2 opacity",
    0xE00: "PrintIM data", 0x2003: "Time info", 0x8000: "Maker note version", 0x8001: "Scene mode", 0x8002: "Highlight warning",
    0x8003: "Dark focus environment", 0x8004: "White balance, red", 0x8005: "White balance, green", 0x8006: "White balance, blue", 0x8008: "Text stamp 3",
    0x8009: "Text stamp 4", 0x8010: "Baby or pet age", 0x8012: "Transform"
};

// Leica cameras that are made by Panasonic have the same tags as Panasonic's own. These are
// for the X, T, SL, and Q series.
const MAKER_LEICA_TAGS = {
    0x303: "Lens type", 0x305: "Serial number", 0x404: "Autofocus configuration", 0x407: "Original file name", 0x408: "Original directory",
    0x40A: "Focus info", 0x40D: "Exposure mode", 0x410: "Shot info", 0x412: "Film mode", 0x413: "White balance levels", 0x418: "Raw image size",
    0x41E: "Autofocus mode selector", 0x44D: "Autofocus point position", 0x500: "Internal serial number", 0x5FF: "Camera IFD"
};

// For the S series, and the M series since 2012
const MAKER_LEICA_M_TAGS = {
    0x300: "Preview image", 0x303: "Lens type", 0x304: "Focus distance", 0x311: "External sensor brightness", 0x312: "Measured light value",
    0x320: "Firmware version", 0x321: "Lens serial number", 0x34C: "User profile", 0x359: "ISO speed selected", 0x35A: "F-number",
    0x35B: "Correlated color temperature", 0x35C: "Color tint", 0x35D: "White point", 0x370: "Lens profile name"
};

// For the M8
const MAKER_LEICA_M8_TAGS = {
    0x300: "Quality", 0x302: "User profile", 0x303: "Serial number", 0x304: "White balance", 0x310: "Lens type", 0x311: "External sensor brightness",
    0x312: "Measured light value", 0x313: "Approximate F-number", 0x320: "Camera temperature", 0x321: "Color temperature", 0x322: "White balance, red",
    0x323: "White balance, green", 0x324: "White balance, blue", 0x325: "UV/IR filter correction", 0x330: "CCD version", 0x331: "CCD board version",
    0x332: "Controller board version", 0x333: "M16C version", 0x340: "Image ID number"
};

// For the M9 and M Monochrom. Its directories have these tags too.
const MAKER_LEICA_M9_TAGS = {
    0x3000: "Picture settings", 0x3100: "Camera info", 0x3400: "Exposure info", 0x3900: "Data", 0x300A: "Contrast", 0x300B: "Sharpening", 0x300D: "Saturation",
    0x3033: "White balance", 0x3034: "JPEG quality", 0x3036: "White balance levels", 0x3038: "User profile", 0x303A: "JPEG size", 0x3103: "Serial number",
    0x3109: "Firmware version", 0x312A: "Base ISO speed", 0x312B: "Sensor width", 0x312C: "Sensor height", 0x312D: "Sensor bit depth",
    0x3402: "Camera temperature", 0x3405: "Lens type", 0x3406: "Approximate F-number", 0x3407: "Measured light value", 0x3408: "External sensor brightness",
    0x3901: "Data 1", 0x3902: "Data 2"
};

const MAKER_OLYMPUS_TAGS = {
    0x0: "Maker note version", 0x1: "Camera settings (Minolta)", 0x3: "Camera settings (Minolta)", 0x40: "Compressed image size", 0x81: "Preview image",
    0x88: "Preview image position", 0x89: "Preview image size", 0x100: "Thumbnail image", 0x104: "Body firmware version", 0x200: "Special mode",
    0x201: "Quality", 0x202: "Macro", 0x203: "Black and white mode", 0x204: "Digital zoom", 0x205: "Focal plane diagonal", 0x206: "Lens distortion parameters",
    0x207: "Camera type", 0x208: "Picture info", 0x209: "Camera ID", 0x20B: "Image width", 0x20C: "Image height", 0x20D: "Software", 0x280: "Preview image",
    0x300: "Pre-capture frames", 0x301: "White board", 0x302: "One-touch white balance", 0x303: "White balance bracketing", 0x304: "White balance bias",
    0x400: "Sensor area", 0x401: "Black level", 0x403: "Scene mode", 0x404: "Serial number", 0x405: "Firmware", 0xE00: "PrintIM data", 0xF00: "Data dump",
    0xF01: "Data dump 2", 0xF04: "Zoomed preview position", 0xF05: "Zoomed preview length", 0xF06: "Zoomed preview size", 0x1000: "Shutter speed",
    0x1001: "ISO speed", 0x1002: "Aperture", 0x1003: "Brightness", 0x1004: "Flash mode", 0x1005: "Flash device", 0x1006: "Exposure compensation",
    0x1007: "Sensor temperature", 0x1008: "Lens temperature", 0x1009: "Light condition", 0x100A: "Focus range", 0x100B: "Focus mode",
    0x100C: "Manual focus distance", 0x100D: "Zoom step count", 0x100E: "Focus step count", 0x100F: "Sharpness", 0x1010: "Flash charge level",
    0x1011: "Color matrix", 0x1012: "Black level", 0x1013: "Color temperature, blue/green", 0x1014: "Color temperature, red/green", 0x1015: "White balance mode",
    0x1017: "Red balance", 0x1018: "Blue balance", 0x1019: "Color matrix number", 0x101A: "Serial number", 0x101B: "External flash autoexposure 1, zero",
    0x101C: "External flash autoexposure 2, zero", 0x101D: "Internal flash autoexposure 1, zero", 0x101E: "Internal flash autoexposure 2, zero",
    0x101F: "External flash autoexposure 1", 0x1020: "External flash autoexposure 2", 0x1021: "Internal flash autoexposure 1",
    0x1022: "Internal flash autoexposure 2", 0x1023: "Flash exposure compensation", 0x1024: "Internal flash table", 0x1025: "External flash G value",
    0x1026: "External flash bounce", 0x1027: "External flash zoom", 0x1028: "External flash mode", 0x1029: "Contrast", 0x102A: "Sharpness factor",
    0x102B: "Color control", 0x102C: "Valid bits", 0x102D: "Coring filter", 0x102E: "Image width", 0x102F: "Image height", 0x1030: "Scene detection",
    0x1031: "Scene area", 0x1033: "Scene detection data", 0x1034: "Compression ratio", 0x1035: "Preview image valid", 0x1036: "Preview image position",
    0x1037: "Preview image size", 0x1038: "Autofocus result", 0x1039: "CCD scan mode", 0x103A: "Noise reduction", 0x103B: "Focus step, infinity",
    0x103C: "Focus step, near", 0x103D: "Light value, center", 0x103E: "Light value, periphery", 0x103F: "Field count", 0x2010: "Equipment",
    0x2020: "Camera settings", 0x2030: "Raw development", 0x2031: "Raw development 2", 0x2040: "Image processing", 0x2050: "Focus info", 0x3000: "Raw info",
    0x4000: "Main info", 0x5000: "Unknown info"
};

const MAKER_OLYMPUS_EQUIPMENT_TAGS = {
    0x0: "Version", 0x100: "Camera type", 0x101: "Serial number", 0x102: "Internal serial number", 0x103: "Focal plane diagonal",
    0x104: "Body firmware version", 0x201: "Lens type", 0x202: "Lens serial number", 0x203: "Lens model", 0x204: "Lens firmware version",
    0x205: "Max aperture at min focal", 0x206: "Max aperture at max focal", 0x207: "Minimum focal length", 0x208: "Maximum focal length", 0x20A: "Max aperture",
    0x20B: "Lens properties", 0x301: "Extender", 0x302: "Extender serial number", 0x303: "Extender model", 0x304: "Extender firmware version",
    0x403: "Conversion lens", 0x1000: "Flash type", 0x1001: "Flash model", 0x1002: "Flash firmware version", 0x1003: "Flash serial number"
};

const MAKER_OLYMPUS_SETTINGS_TAGS = {
    0x0: "Version", 0x100: "Preview image valid", 0x101: "Preview image position", 0x102: "Preview image size", 0x200: "Exposure mode",
    0x201: "Autoexposure lock", 0x202: "Metering mode", 0x203: "Exposure shift", 0x204: "ND filter", 0x300: "Macro mode", 0x301: "Focus mode",
    0x302: "Focus process", 0x303: "Autofocus search", 0x304: "Autofocus areas", 0x305: "Autofocus point selected", 0x306: "Autofocus fine-tuning",
    0x307: "Autofocus fine-tuning adjustment", 0x308: "Focus bracketing step size", 0x309: "AI subject tracking mode", 0x30A: "Autofocus target info",
    0x30B: "Subject detection info", 0x400: "Flash mode", 0x401: "Flash exposure compensation", 0x403: "Flash remote control", 0x404: "Flash control mode",
    0x405: "Flash intensity", 0x406: "Manual flash strength", 0x500: "White balance", 0x501: "White balance temperature", 0x502: "White balance bracketing",
    0x503: "Custom saturation", 0x504: "Modified saturation", 0x505: "Contrast", 0x506: "Sharpness", 0x507: "Color space", 0x509: "Scene mode",
    0x50A: "Noise reduction", 0x50B: "Distortion correction", 0x50C: "Shading compensation", 0x50D: "Compression factor", 0x50F: "Gradation",
    0x520: "Picture mode", 0x521: "Picture mode saturation", 0x522: "Picture mode hue", 0x523: "Picture mode contrast", 0x524: "Picture mode sharpness",
    0x525: "Picture mode black and white filter", 0x526: "Picture mode tone", 0x527: "Noise filter", 0x529: "Art filter", 0x52C: "Magic filter",
    0x52D: "Picture mode effect", 0x52E: "Tone level", 0x52F: "Art filter effect", 0x532: "Color creator effect", 0x537: "Monochrome profile settings",
    0x538: "Film grain effect", 0x539: "Color profile settings", 0x53A: "Monochrome vignetting", 0x53B: "Monochrome color", 0x600: "Drive mode",
    0x601: "Panorama mode", 0x603: "Image quality", 0x604: "Image stabilization", 0x804: "Stacked image", 0x821: "Auto ISO settings",
    0x900: "Barometer pressure", 0x901: "Barometer reading", 0x902: "Extended white balance detection", 0x903: "Roll angle", 0x904: "Pitch angle",
    0x908: "Date and time (UTC)"
};

const MAKER_OLYMPUS_DEVELOPMENT_TAGS = {
    0x0: "Version", 0x100: "Exposure bias", 0x101: "White balance value", 0x102: "White balance fine adjustment", 0x103: "Gray point",
    0x104: "Saturation emphasis", 0x105: "Memory color emphasis", 0x106: "Contrast", 0x107: "Sharpness", 0x108: "Color space", 0x109: "Engine",
    0x10A: "Noise reduction", 0x10B: "Edit status", 0x10C: "Settings"
};

const MAKER_OLYMPUS_DEVELOPMENT2_TAGS = {
    0x0: "Version", 0x100: "Exposure bias", 0x101: "White balance", 0x102: "White balance value", 0x103: "White balance fine adjustment",
    0x104: "Gray point", 0x105: "Contrast", 0x106: "Sharpness", 0x107: "Saturation emphasis", 0x108: "Memory color emphasis", 0x109: "Color space",
    0x10A: "Noise reduction", 0x10B: "Engine", 0x10C: "Picture mode", 0x10D: "Picture mode saturation", 0x10E: "Picture mode contrast",
    0x10F: "Picture mode sharpness", 0x110: "Picture mode black and white filter", 0x111: "Picture mode tone", 0x112: "Gradation", 0x113: "Saturation",
    0x119: "Auto gradation", 0x120: "Picture mode noise filter", 0x121: "Art filter"
};

const MAKER_OLYMPUS_PROCESSING_TAGS = {
    0x0: "Version", 0x100: "White balance levels", 0x102: "White balance levels, 3000 K", 0x103: "White balance levels, 3300 K",
    0x104: "White balance levels, 3600 K", 0x105: "White balance levels, 3900 K", 0x106: "White balance levels, 4000 K", 0x107: "White balance levels, 4300 K",
    0x108: "White balance levels, 4500 K", 0x109: "White balance levels, 4800 K", 0x10A: "White balance levels, 5300 K", 0x10B: "White balance levels, 6000 K",
    0x10C: "White balance levels, 6600 K", 0x10D: "White balance levels, 7500 K", 0x10E: "White balance levels, custom 1",
    0x10F: "White balance levels, custom 2", 0x110: "White balance levels, custom 3", 0x111: "White balance levels, custom 4", 0x113: "Green level, 3000 K",
    0x114: "Green level, 3300 K", 0x115: "Green level, 3600 K", 0x116: "Green level, 3900 K", 0x117: "Green level, 4000 K", 0x118: "Green level, 4300 K",
    0x119: "Green level, 4500 K", 0x11A: "Green level, 4800 K", 0x11B: "Green level, 5300 K", 0x11C: "Green level, 6000 K", 0x11D: "Green level, 6600 K",
    0x11E: "Green level, 7500 K", 0x11F: "Green level", 0x200: "Color matrix", 0x300: "Enhancer", 0x301: "Enhancer values", 0x310: "Coring filter",
    0x311: "Coring values", 0x600: "Black level", 0x610: "Gain base", 0x611: "Valid bits", 0x612: "Crop left", 0x613: "Crop top", 0x614: "Crop width",
    0x615: "Crop height", 0x805: "Sensor calibration", 0x1010: "Noise reduction", 0x1011: "Distortion correction", 0x1012: "Shading compensation",
    0x101C: "Multiple exposure mode", 0x1112: "Aspect ratio", 0x1113: "Aspect frame", 0x1200: "Faces detected", 0x1201: "Face detection area",
    0x1202: "Maximum number of faces", 0x1203: "Face detection frame size", 0x1207: "Face detection frame crop", 0x1306: "Camera temperature",
    0x1900: "Keystone compensation", 0x1901: "Keystone direction", 0x1906: "Keystone value", 0x2110: "Graduated ND filter type"
};

const MAKER_OLYMPUS_FOCUS_TAGS = {
    0x0: "Version", 0x209: "Autofocus", 0x210: "Scene detection", 0x211: "Scene area", 0x212: "Scene detection data", 0x300: "Zoom step count",
    0x301: "Focus step count", 0x303: "Focus step, infinity", 0x304: "Focus step, near", 0x305: "Focus distance", 0x308: "Autofocus point",
    0x31B: "Autofocus point details", 0x328: "Autofocus info", 0x1201: "External flash", 0x1203: "External flash guide number", 0x1204: "External flash bounce",
    0x1205: "External flash zoom", 0x1208: "Internal flash", 0x1209: "Manual flash", 0x120A: "Macro LED", 0x1500: "Sensor temperature",
    0x1600: "Image stabilization", 0x2100: "Anti-shock waiting time"
};

const MAKER_OLYMPUS_RAW_TAGS = {
    0x0: "Version", 0x100: "White balance levels used", 0x110: "White balance levels, auto", 0x120: "White balance levels, shade",
    0x121: "White balance levels, cloudy", 0x122: "White balance levels, fine weather", 0x123: "White balance levels, tungsten",
    0x124: "White balance levels, evening sunlight", 0x130: "White balance levels, daylight fluorescent", 0x131: "White balance levels, day white fluorescent",
    0x132: "White balance levels, cool white fluorescent", 0x133: "White balance levels, white fluorescent", 0x200: "Color matrix", 0x310: "Coring filter",
    0x311: "Coring values", 0x600: "Black level", 0x601: "YCbCr coefficients", 0x611: "Valid bits", 0x612: "Crop left", 0x613: "Crop top",
    0x614: "Crop width", 0x615: "Crop height", 0x1000: "Light source", 0x1001: "White balance compensation", 0x1010: "Saturation setting",
    0x1011: "Hue setting", 0x1012: "Contrast setting", 0x1013: "Sharpness setting", 0x2000: "Camedia Master exposure compensation",
    0x2001: "Camedia Master white balance", 0x2002: "Camedia Master white balance compensation", 0x2010: "Camedia Master gray point",
    0x2020: "Camedia Master saturation", 0x2021: "Camedia Master hue", 0x2022: "Camedia Master contrast", 0x2023: "Camedia Master sharpness"
};

const MAKER_MINOLTA_TAGS = {
    0x0: "Maker note version", 0x1: "Camera settings", 0x3: "Camera settings", 0x4: "Camera settings", 0x10: "Camera info", 0x18: "Image stabilization",
    0x20: "White balance info", 0x40: "Compressed image size", 0x81: "Preview image", 0x88: "Preview image position", 0x89: "Preview image size",
    0x100: "Scene mode", 0x101: "Color mode", 0x102: "Quality", 0x103: "Image size", 0x104: "Flash exposure compensation", 0x105: "Teleconverter",
    0x107: "Image stabilization", 0x109: "Raw and JPEG recording", 0x10A: "Zone matching", 0x10B: "Color temperature", 0x10C: "Lens type",
    0x111: "Color compensation filter", 0x112: "White balance fine-tuning", 0x113: "Image stabilization", 0x114: "Camera settings", 0x115: "White balance",
    0xE00: "PrintIM data", 0xF00: "Camera settings 2"
};

const MAKER_SONY_TAGS = {
    0x10: "Camera info", 0x20: "Focus info", 0x102: "Quality", 0x104: "Flash exposure compensation", 0x105: "Teleconverter",
    0x112: "White balance fine-tuning", 0x114: "Camera settings", 0x115: "White balance", 0x116: "Extra info", 0xE00: "PrintIM data",
    0x1000: "Multi-burst mode", 0x1001: "Multi-burst image width", 0x1002: "Multi-burst image height", 0x1003: "Panorama", 0x2001: "Preview image",
    0x2002: "Rating", 0x2004: "Contrast", 0x2005: "Saturation", 0x2006: "Sharpness", 0x2007: "Brightness", 0x2008: "Long exposure noise reduction",
    0x2009: "High ISO noise reduction", 0x200A: "HDR", 0x200B: "Multi-frame noise reduction", 0x200E: "Picture effect", 0x200F: "Soft skin effect",
    0x2010: "Camera data, encrypted", 0x2011: "Vignetting correction", 0x2012: "Lateral chromatic aberration correction", 0x2013: "Distortion correction",
    0x2014: "White balance shift", 0x2016: "Auto portrait framed", 0x2017: "Flash action", 0x201A: "Electronic front curtain shutter", 0x201B: "Focus mode",
    0x201C: "Autofocus area mode", 0x201D: "Flexible spot position", 0x201E: "Autofocus point selected", 0x2020: "Autofocus points used",
    0x2021: "Autofocus tracking", 0x2022: "Focal plane autofocus points used", 0x2023: "Multi-frame noise reduction effect",
    0x2026: "White balance shift, precise", 0x2027: "Focus location", 0x2028: "Variable low-pass filter", 0x2029: "Raw file type",
    0x202A: "Focal plane autofocus point locations", 0x202B: "Priority in auto white balance", 0x202C: "Metering mode", 0x202D: "Exposure standard adjustment",
    0x202E: "Quality", 0x202F: "Pixel shift info", 0x2031: "Serial number", 0x2032: "Shadows", 0x2033: "Highlights", 0x2034: "Fade", 0x2035: "Sharpness range",
    0x2036: "Clarity", 0x2037: "Focus frame size", 0x2039: "JPEG or HEIF", 0x2044: "Hidden info", 0x204A: "Focus location 2", 0x205C: "Step crop shooting",
    0x3000: "Shot info", 0x900B: "Face data, encrypted", 0x9050: "Shutter and lens data, encrypted", 0x9400: "Sequence data, encrypted",
    0x9401: "ISO data, encrypted", 0x9402: "Focus data, encrypted", 0x9403: "Temperature data, encrypted", 0x9404: "Exposure data, encrypted",
    0x9405: "Exposure and lens data, encrypted", 0x9406: "Battery data, encrypted", 0x940A: "Autofocus points selected, encrypted", 0x940C: "Lens mount data, encrypted",
    0x940E: "Autofocus data, encrypted", 0x9416: "Exposure and lens data, encrypted", 0xB000: "File format", 0xB001: "Model ID", 0xB020: "Creative style",
    0xB021: "Color temperature", 0xB022: "Color compensation filter", 0xB023: "Scene mode", 0xB024: "Zone matching", 0xB025: "Dynamic range optimizer",
    0xB026: "Image stabilization", 0xB027: "Lens type", 0xB028: "Minolta maker note", 0xB029: "Color mode", 0xB02A: "Lens specification",
    0xB02B: "Full image size", 0xB02C: "Preview image size", 0xB040: "Macro", 0xB041: "Exposure mode", 0xB042: "Focus mode", 0xB043: "Autofocus area mode",
    0xB044: "Autofocus illuminator", 0xB047: "JPEG quality", 0xB048: "Flash level", 0xB049: "Release mode", 0xB04A: "Sequence number", 0xB04B: "Anti-blur",
    0xB04E: "Focus mode", 0xB04F: "Dynamic range optimizer", 0xB050: "High ISO noise reduction 2", 0xB052: "Intelligent auto", 0xB054: "White balance"
};

const MAKER_SONY_ERICSSON_TAGS = { 0x201: "Preview image position", 0x202: "Preview image size", 0x2000: "Maker note version" };

const MAKER_APPLE_TAGS = {
    0x1: "Maker note version", 0x2: "Auto exposure matrix", 0x3: "Run time", 0x4: "Auto exposure stable", 0x5: "Auto exposure target",
    0x6: "Auto exposure average", 0x7: "Autofocus stable", 0x8: "Acceleration vector", 0xA: "HDR image type", 0xB: "Burst UUID", 0xC: "Focus distance range",
    0xF: "Image stabilization type", 0x11: "Content identifier", 0x14: "Image capture type", 0x15: "Image unique ID", 0x17: "Live photo video index",
    0x19: "Image processing flags", 0x1A: "Quality hint", 0x1D: "Luminance noise amplitude", 0x1F: "Photos app feature flags", 0x20: "Image capture request ID",
    0x21: "HDR headroom", 0x23: "Autofocus performance", 0x25: "Scene flags", 0x26: "Signal-to-noise ratio type", 0x27: "Signal-to-noise ratio",
    0x2B: "Photo identifier", 0x2D: "Color temperature", 0x2E: "Camera type", 0x2F: "Focus position", 0x30: "HDR gain", 0x38: "Autofocus measured depth",
    0x3D: "Autofocus confidence", 0x3E: "Color correction matrix", 0x3F: "Green ghost mitigation status", 0x40: "Semantic style",
    0x41: "Semantic style rendering version", 0x42: "Semantic style preset"
};

const MAKER_PENTAX_TAGS = {
    0x0: "Maker note version", 0x1: "Model type", 0x2: "Preview image dimensions", 0x3: "Preview image size", 0x4: "Preview image position", 0x5: "Model ID",
    0x6: "Date", 0x7: "Time", 0x8: "Quality", 0x9: "Image size", 0xB: "Picture mode", 0xC: "Flash mode", 0xD: "Focus mode", 0xE: "Autofocus point selected",
    0xF: "Autofocus points in focus", 0x10: "Focus position", 0x12: "Exposure time", 0x13: "F-number", 0x14: "ISO speed", 0x15: "Light reading",
    0x16: "Exposure compensation", 0x17: "Metering mode", 0x18: "Auto bracketing", 0x19: "White balance", 0x1A: "White balance mode", 0x1B: "Blue balance",
    0x1C: "Red balance", 0x1D: "Focal length", 0x1E: "Digital zoom", 0x1F: "Saturation", 0x20: "Contrast", 0x21: "Sharpness", 0x22: "World time location",
    0x23: "Hometown", 0x24: "Destination", 0x25: "Hometown daylight saving time", 0x26: "Destination daylight saving time", 0x27: "DSP firmware version",
    0x28: "CPU firmware version", 0x29: "Frame number", 0x2D: "Effective light value", 0x32: "Image editing", 0x33: "Picture mode", 0x34: "Drive mode",
    0x35: "Sensor size", 0x37: "Color space", 0x38: "Image area offset", 0x39: "Raw image size", 0x3C: "Autofocus points in focus", 0x3D: "Data scaling",
    0x3E: "Preview image borders", 0x3F: "Lens type", 0x40: "Sensitivity adjustment", 0x41: "Image edit count", 0x47: "Camera temperature",
    0x48: "Autoexposure lock", 0x49: "Noise reduction", 0x4D: "Flash exposure compensation", 0x4F: "Image tone", 0x50: "Color temperature",
    0x53: "Color temperature, daylight", 0x54: "Color temperature, shade", 0x55: "Color temperature, cloudy", 0x56: "Color temperature, tungsten",
    0x57: "Color temperature, daylight fluorescent", 0x58: "Color temperature, day white fluorescent", 0x59: "Color temperature, white fluorescent",
    0x5A: "Color temperature, flash", 0x5C: "Shake reduction info", 0x5D: "Shutter count", 0x60: "Face info", 0x62: "Raw development process", 0x67: "Hue",
    0x68: "Auto white balance info", 0x69: "Dynamic range expansion", 0x6B: "Time info", 0x6C: "High or low key adjustment", 0x6D: "Contrast, highlights",
    0x6E: "Contrast, shadows", 0x6F: "Contrast adjustment for highlights and shadows", 0x70: "Fine sharpness", 0x71: "High ISO noise reduction",
    0x72: "Autofocus adjustment", 0x73: "Monochrome filter effect", 0x74: "Monochrome toning", 0x76: "Face detection", 0x77: "Face detection frame size",
    0x79: "Shadow correction", 0x7A: "Auto ISO minimum speed", 0x7B: "Cross-processing", 0x7D: "Lens correction", 0x7E: "White level",
    0x7F: "Bleach bypass toning", 0x80: "Aspect ratio", 0x82: "Blur control", 0x85: "HDR", 0x87: "Shutter type", 0x88: "Neutral density filter",
    0x8B: "ISO speed", 0x92: "Interval shooting", 0x95: "Skin tone correction", 0x96: "Clarity control", 0x98: "Crop mode", 0x99: "Snap focus distance",
    0x9E: "Highlight diffusion filter", 0x200: "Black point", 0x201: "White point", 0x203: "Color matrix A", 0x204: "Color matrix B",
    0x205: "Camera settings", 0x206: "Autoexposure info", 0x207: "Lens info", 0x208: "Flash info", 0x209: "Autoexposure metering segments",
    0x20A: "Flash metering segments", 0x20B: "Secondary flash metering segments", 0x20D: "White balance levels, daylight",
    0x20E: "White balance levels, shade", 0x20F: "White balance levels, cloudy", 0x210: "White balance levels, tungsten",
    0x211: "White balance levels, daylight fluorescent", 0x212: "White balance levels, day white fluorescent", 0x213: "White balance levels, white fluorescent",
    0x214: "White balance levels, flash", 0x215: "Camera info", 0x216: "Battery info", 0x21B: "Saturation info", 0x21C: "Color matrix A 2",
    0x21D: "Color matrix B 2", 0x21F: "Autofocus info", 0x220: "Huffman table", 0x221: "White balance by color temperature", 0x222: "Color info",
    0x224: "Exposure step info", 0x226: "Shot info", 0x227: "Face positions", 0x228: "Face sizes", 0x229: "Serial number", 0x22A: "Filter info",
    0x22B: "Level info", 0x22D: "White balance levels", 0x22E: "Artist", 0x22F: "Copyright", 0x230: "Firmware version", 0x231: "Contrast autofocus area",
    0x235: "Cross-processing parameters", 0x238: "Continuous autofocus point info", 0x239: "Lens info (Q series)", 0x23F: "Model", 0x243: "Pixel shift info",
    0x245: "Autofocus point info", 0x247: "Image control", 0x3FE: "Data dump", 0x3FF: "Temperature info", 0x402: "Tone curve", 0x403: "Tone curves",
    0x40B: "Face info", 0x40C: "Autofocus info", 0xE00: "PrintIM data"
};

// Some early Optio cameras
const MAKER_PENTAX2_TAGS = {
    0x1: "Recording mode", 0x2: "Quality", 0x3: "Focus mode", 0x4: "Flash mode", 0x7: "White balance", 0xA: "Digital zoom", 0xB: "Sharpness", 0xC: "Contrast",
    0xD: "Saturation", 0x14: "ISO speed", 0x17: "Color filter", 0xE00: "PrintIM data", 0x1000: "Hometown code", 0x1001: "Destination code"
};

const MAKER_SAMSUNG_TAGS = {
    0x1: "Maker note version", 0x2: "Device type", 0x3: "Model ID", 0x11: "Orientation info", 0x20: "Smart album color", 0x21: "Picture wizard",
    0x30: "Local location name", 0x31: "Location name", 0x35: "Preview IFD", 0x40: "Raw data byte order", 0x41: "White balance setup",
    0x43: "Camera temperature", 0x50: "Raw data color filter pattern", 0x100: "Face detection", 0x120: "Face recognition", 0x123: "Face name",
    0xA001: "Firmware name", 0xA002: "Serial number", 0xA003: "Lens type", 0xA004: "Lens firmware", 0xA005: "Internal lens serial number",
    0xA010: "Sensor areas", 0xA011: "Color space", 0xA012: "Smart range", 0xA013: "Exposure compensation", 0xA014: "ISO speed", 0xA018: "Exposure time",
    0xA019: "F-number", 0xA01A: "Focal length 35mm-equivalent", 0xA020: "Encryption key", 0xA021: "White balance levels, uncorrected",
    0xA022: "White balance levels, auto", 0xA023: "White balance levels, illuminator 1", 0xA024: "White balance levels, illuminator 2",
    0xA025: "Highlight linearity limit", 0xA028: "White balance levels, black", 0xA030: "Color matrix", 0xA031: "Color matrix, sRGB",
    0xA032: "Color matrix, Adobe RGB", 0xA033: "CbCr matrix, default", 0xA034: "CbCr matrix", 0xA035: "CbCr gain, default", 0xA036: "CbCr gain",
    0xA040: "Tone curve, sRGB default", 0xA041: "Tone curve, Adobe RGB default", 0xA042: "Tone curve, sRGB", 0xA043: "Tone curve, Adobe RGB",
    0xA048: "Raw data", 0xA050: "Distortion", 0xA051: "Chromatic aberration", 0xA052: "Vignetting", 0xA053: "Vignetting correction", 0xA054: "Vignetting setting"
};

const MAKER_CASIO_TAGS = {
    0x1: "Recording mode", 0x2: "Quality", 0x3: "Focus mode", 0x4: "Flash mode", 0x5: "Flash intensity", 0x6: "Object distance", 0x7: "White balance",
    0xA: "Digital zoom", 0xB: "Sharpness", 0xC: "Contrast", 0xD: "Saturation", 0x14: "ISO speed", 0x15: "Firmware date", 0x16: "Enhancement",
    0x17: "Color filter", 0x18: "Autofocus point", 0x19: "Flash intensity", 0xE00: "PrintIM data"
};

const MAKER_CASIO2_TAGS = {
    0x2: "Preview image dimensions", 0x3: "Preview image size", 0x4: "Preview image position", 0x8: "Quality mode", 0x9: "Image size", 0xD: "Focus mode",
    0x14: "ISO speed", 0x19: "White balance", 0x1D: "Focal length", 0x1F: "Saturation", 0x20: "Contrast", 0x21: "Sharpness", 0xE00: "PrintIM data",
    0x2000: "Preview image", 0x2001: "Firmware date", 0x2011: "White balance bias", 0x2012: "White balance", 0x2021: "Autofocus point position",
    0x2022: "Object distance", 0x2034: "Flash distance", 0x2076: "Special effect mode", 0x2089: "Face info", 0x211C: "Faces detected", 0x3000: "Recording mode",
    0x3001: "Release mode", 0x3002: "Quality", 0x3003: "Focus mode", 0x3006: "Hometown", 0x3007: "Best Shot mode", 0x3008: "Auto ISO",
    0x3009: "Autofocus mode", 0x3011: "Sharpness", 0x3012: "Contrast", 0x3013: "Saturation", 0x3014: "ISO speed", 0x3015: "Color mode", 0x3016: "Enhancement",
    0x3017: "Color filter", 0x301B: "Art mode", 0x301C: "Sequence number", 0x301D: "Bracketing sequence", 0x3020: "Image stabilization",
    0x302A: "Lighting mode", 0x302B: "Portrait refiner", 0x3030: "Special effect level", 0x3031: "Special effect setting", 0x3103: "Drive mode",
    0x310B: "Art mode parameters", 0x4001: "Capture frame rate", 0x4003: "Video quality"
};

const MAKER_SANYO_TAGS = {
    0xFF: "Maker note offset", 0x100: "Thumbnail image", 0x200: "Special mode", 0x201: "Quality", 0x202: "Macro", 0x204: "Digital zoom",
    0x207: "Software version", 0x208: "Picture info", 0x209: "Camera ID", 0x20E: "Sequential shot", 0x20F: "Wide range", 0x210: "Color adjustment mode",
    0x213: "Quick shot", 0x214: "Self-timer", 0x216: "Voice memo", 0x217: "Record shutter release", 0x218: "Flicker reduction", 0x219: "Optical zoom",
    0x21B: "Digital zoom on", 0x21D: "Special light source", 0x21E: "Resaved", 0x21F: "Scene selection", 0x223: "Manual focus distance",
    0x224: "Sequence shot interval", 0x225: "Flash mode", 0xE00: "PrintIM data", 0xF00: "Data dump"
};

const MAKER_SIGMA_COMMON_TAGS = {
    0x2: "Serial number", 0x3: "Drive mode", 0x4: "Resolution mode", 0x5: "Autofocus mode", 0x6: "Focus setting", 0x7: "White balance", 0x8: "Exposure mode",
    0x9: "Metering mode", 0xA: "Lens focal range", 0xB: "Color space", 0xC: "Exposure compensation", 0xD: "Contrast", 0xE: "Shadow", 0xF: "Highlight",
    0x10: "Saturation", 0x11: "Sharpness", 0x12: "X3 fill light", 0x14: "Color adjustment", 0x15: "Adjustment mode", 0x16: "Quality", 0x17: "Firmware",
    0x18: "Software", 0x19: "Auto bracketing", 0x84: "Model", 0x86: "ISO speed", 0x87: "Resolution mode", 0x88: "White balance", 0x8C: "Firmware",
    0x113: "Picture mode strength", 0x11F: "Camera calibration", 0x120: "White balance settings", 0x121: "White balance settings 2", 0x138: "Fade",
    0x139: "Vignette"
};
const MAKER_SIGMA_TAGS = Object.assign({
    0x1A: "Preview image position", 0x1B: "Preview image size", 0x1C: "Preview image dimensions", 0x1D: "Maker note version", 0x1F: "Autofocus point",
    0x22: "File format", 0x24: "Calibration", 0x2C: "Color mode", 0x30: "Lens aperture range", 0x31: "F-number", 0x32: "Exposure time", 0x33: "Exposure time 2",
    0x34: "Burst shot", 0x35: "Exposure compensation", 0x39: "Sensor temperature", 0x3A: "Flash exposure compensation", 0x3B: "Firmware",
    0x3C: "White balance", 0x3D: "Picture mode"
}, MAKER_SIGMA_COMMON_TAGS);
// For the SD1, and the Merrill and Quattro models
const MAKER_SIGMA2_TAGS = Object.assign({
    0x1C: "Preview image position", 0x1D: "Preview image size", 0x1E: "Preview image dimensions", 0x1F: "Maker note version", 0x26: "File format",
    0x27: "Lens type", 0x2A: "Lens focal range", 0x2B: "Lens maximum aperture range", 0x2C: "Color mode", 0x30: "Calibration",
    0x47: "Exposure compensation", 0x48: "Lens aperture range", 0x49: "F-number", 0x4A: "Exposure time", 0x4B: "Exposure time 2",
    0x4D: "Exposure compensation", 0x55: "Sensor temperature", 0x56: "Flash exposure compensation", 0x57: "Firmware 2", 0x58: "White balance",
    0x59: "Digital filter"
}, MAKER_SIGMA_COMMON_TAGS);

const MAKER_DJI_TAGS = {
    0x1: "Make", 0x3: "Speed X", 0x4: "Speed Y", 0x5: "Speed Z", 0x6: "Pitch", 0x7: "Yaw", 0x8: "Roll", 0x9: "Camera pitch", 0xA: "Camera yaw",
    0xB: "Camera roll"
};

const MAKER_NINTENDO_TAGS = { 0x1101: "Camera info" };

// Kodak has had many kinds of maker notes. These are for the later EasyShare cameras, and for the
// PixPro cameras.
const MAKER_KODAK_TAGS = {
    0x104: "Firmware version", 0x203: "Picture effect", 0x207: "Model", 0x300: "Make", 0x308: "Lens serial number", 0x309: "Lens model", 0x30D: "Level meter",
    0x311: "Pitch", 0x312: "Yaw", 0x313: "Roll", 0xFC00: "Settings directory 0", 0xFC01: "Settings directory 1", 0xFC02: "Settings directory 2",
    0xFC03: "Settings directory 3", 0xFC04: "Settings directory 4", 0xFC05: "Settings directory 5", 0xFC06: "Settings directory 6",
    0xFCFF: "Settings directory 255", 0xFF00: "Camera info"
};

// For the Z981, which otherwise has the same tags as Pentax cameras
const MAKER_KODAK_Z981_TAGS = Object.assign({ 0xFF00: "Camera info" }, MAKER_PENTAX_TAGS);

// The directory in the raw files of professional Kodak cameras. This has only the more useful ones
// of several hundred tags, since the others are for calibration.
const MAKER_KODAK_RAW_TAGS = {
    0x0: "Version", 0x3: "Exposure value", 0x3E9: "Original file name", 0x3EB: "Sensor left border", 0x3EC: "Sensor top border", 0x3ED: "Sensor image width",
    0x3EE: "Sensor image height", 0x3EF: "Black level, top", 0x3F0: "Black level, bottom", 0x3F1: "Settings as text", 0x3F2: "Flash mode",
    0x3F3: "Flash compensation", 0x3F4: "Drive mode", 0x3F5: "Focus mode", 0x3F8: "Minimum aperture", 0x3F9: "Maximum aperture", 0x3FA: "White balance mode",
    0x3FB: "White balance detected", 0x3FC: "White balance", 0x3FD: "Processing parameters", 0x3FE: "Image absolute X", 0x3FF: "Image absolute Y",
    0x400: "Application key", 0x401: "Time", 0x402: "GPS", 0x403: "Event log, capture", 0x404: "Component table", 0x405: "Custom illuminant",
    0x406: "Camera temperature", 0x407: "Adapter voltage", 0x408: "Battery voltage", 0x409: "DAC voltages", 0x40A: "Illuminant detector data",
    0x40B: "Pixel clock frequency", 0x40C: "Center pixel", 0x40D: "Burst count", 0x40E: "Rough black level", 0x40F: "Offset map, horizontal",
    0x410: "Offset map, vertical", 0x411: "Histogram", 0x413: "Sensor temperature", 0x414: "Logic chip version", 0x415: "Firmware version",
    0x416: "Rough black level after", 0x418: "Event log, processing", 0x41A: "Flash used", 0x41B: "Flash type", 0x41C: "Self-timer", 0x41D: "Autofocus mode",
    0x41E: "Lens type", 0x41F: "Image crop X", 0x420: "Image crop Y", 0x423: "Integration time", 0x424: "Bracketing mode", 0x425: "Bracketing step",
    0x426: "Bracketing counter", 0x438: "Main board version", 0x439: "Imager board version", 0x5FD: "Imager power-on delay",
    0x600: "Imager bias settling delay", 0x7D0: "Standard matrix, daylight", 0x7D1: "Standard matrix, tungsten", 0x7D2: "Standard matrix, fluorescent",
    0x7D3: "Standard matrix, flash", 0x7D4: "Standard matrix, custom", 0x7DA: "Deviant matrix, daylight", 0x7DB: "Deviant matrix, tungsten",
    0x7DC: "Deviant matrix, fluorescent", 0x7DD: "Deviant matrix, flash", 0x7DE: "Deviant matrix, custom", 0x7E4: "Unique matrix, daylight",
    0x7E5: "Unique matrix, tungsten", 0x7E6: "Unique matrix, fluorescent", 0x7E7: "Unique matrix, flash", 0x7E8: "Unique matrix, custom",
    0x7E9: "Unique matrix, auto", 0x834: "Standard white, daylight", 0x835: "Standard white, tungsten", 0x836: "Standard white, fluorescent",
    0x837: "Standard white, flash", 0x838: "Standard white, custom", 0x846: "Color temperature", 0x847: "White balance levels, as shot",
    0x848: "White balance levels, daylight", 0x849: "White balance levels, tungsten", 0x84A: "White balance levels, fluorescent",
    0x84B: "White balance levels, flash", 0x84C: "White balance levels, custom", 0x84D: "White balance levels, auto",
    0x852: "White balance multipliers, daylight", 0x853: "White balance multipliers, tungsten", 0x854: "White balance multipliers, fluorescent",
    0x855: "White balance multipliers, flash", 0x85C: "White balance coefficients, daylight", 0x85D: "White balance coefficients, tungsten",
    0x85E: "White balance coefficients, fluorescent", 0x85F: "White balance coefficients, flash", 0x89D: "Analog ISO table", 0x89E: "Analog capture ISO",
    0x89F: "ISO calibration gain", 0x8AB: "Linearity spline tags", 0x8FC: "Monitor matrix", 0x8FD: "Tone scale table", 0x8FE: "Gamma",
    0x901: "Gamma table", 0x903: "Base ISO speed", 0x906: "Defect count", 0x907: "Defect list", 0x909: "Image space", 0x90C: "Image compression table",
    0x90D: "Image expansion table", 0x90F: "Defect ISO code", 0x910: "Base ISO speed, daylight", 0x911: "Base ISO speed, tungsten",
    0x912: "Base ISO speed, fluorescent", 0x913: "Base ISO speed, flash", 0x92E: "Enable sharpening", 0x92F: "Sharpening kernel",
    0x938: "Downsample by 2, horizontal", 0x939: "Downsample by 2, vertical", 0x93A: "Downsample by 4, horizontal", 0x93B: "Downsample by 4, vertical",
    0x93C: "Downsample by 3, horizontal", 0x93D: "Downsample by 3, vertical", 0x93E: "Downsample by 6, horizontal", 0x93F: "Downsample by 6, vertical",
    0x943: "User crop at capture", 0x944: "Image resolution", 0x945: "Image resolution, JPEG", 0x94C: "Unsharp mask parameters, low",
    0x94D: "Unsharp mask parameters, medium", 0x94E: "Unsharp mask parameters, high", 0x94F: "Unsharp mask parameters, host", 0x950: "Edge spline, low",
    0x951: "Edge spline, medium", 0x952: "Edge spline, high", 0x953: "Unsharp mask parameters, host, 6 megapixels",
    0x954: "Unsharp mask parameters, host, 3 megapixels", 0x960: "Pattern imager width", 0x961: "Pattern imager height", 0x962: "Pattern area width",
    0x963: "Pattern area height", 0x96A: "Pattern crop rows 1", 0x96B: "Pattern crop rows 2", 0x96C: "Pattern crop columns 1",
    0x96D: "Pattern crop columns 2", 0x96F: "Stitch rows", 0x970: "Stitch columns", 0x971: "Pixel correction scale", 0x972: "Pixel correction offset",
    0x9C4: "Imager file production level", 0x9C5: "Imager file date", 0x9C6: "Calibration version", 0x9C8: "Camera model", 0x9C9: "Calibration history",
    0x9CA: "Calibration log", 0x9CE: "Sensor serial number", 0xC81: "Image processing file date", 0xCE5: "Firmware version", 0xDBA: "Finish, noise",
    0xDBB: "Finish, sharpening", 0xDBC: "Finish, look", 0xDBD: "Finish, exposure", 0xE4C: "Look", 0xE4D: "Camera model, image processing"
};

/*
 The kinds of maker notes, which are tested in this order. Each one contains a directory in the
 same format as the rest of the metadata:

 signature      What the data starts with, if anything.
 make, model    Patterns for the camera, if the signature isn't enough.
 names          Names of the tags.
 start          Where the directory is, or a function that returns it, given the reader, the position
                of the maker note, and whether it's big-endian. The default is 0.
 order          Where the byte order is given, as "II" or "MM". Without it, it's found by looking at
                the directory, unless bigEndian gives it.
 origin         Position that offsets are relative to. Without it, it's found by looking at the directory.
 padding        Number of unused bytes after the number of entries.

 All other positions are relative to the maker note.
 */
const MAKER_NOTE_TYPES = [
    { signature: "FUJIFILM", names: MAKER_FUJI_TAGS, start: (reader, position) => reader.uintLeAt(position + 8), bigEndian: false, origin: 0 },
    { signature: "Nikon\0\x01", names: MAKER_NIKON1_TAGS, start: 8 },
    // A complete TIFF structure of its own
    { signature: "Nikon\0", names: MAKER_NIKON_TAGS, start: (reader, position, bigEndian) => 10 + reader.uintAt(position + 14, !bigEndian), order: 10, origin: 10 },
    { signature: "OLYMPUS\0", names: MAKER_OLYMPUS_TAGS, start: 12, order: 8, origin: 0 },
    { signature: "OM SYSTEM\0", names: MAKER_OLYMPUS_TAGS, start: 16, order: 12, origin: 0 },
    { signature: "OLYMP\0", names: MAKER_OLYMPUS_TAGS, start: 8 },
    { signature: "EPSON\0", names: MAKER_OLYMPUS_TAGS, start: 8 },
    { signature: "SANYO\0", names: MAKER_SANYO_TAGS, start: 8 },
    { signature: "LEICA\0\0\0", make: /^leica camera/i, names: MAKER_LEICA_M8_TAGS, start: 8 },
    { signature: "LEICA0", names: MAKER_LEICA_M9_TAGS, start: 8, origin: 0 },
    { signature: "LEICA\0\0\0", names: MAKER_PANASONIC_TAGS, start: 8 },
    { signature: "LEICA\0\x02", names: MAKER_LEICA_M_TAGS, start: 8 },
    { signature: "LEICA\0", names: MAKER_LEICA_TAGS, start: 8, origin: 0 },
    { signature: "LEICA CAMERA AG\0", names: MAKER_PANASONIC_TAGS, start: 18 },
    { signature: "Panasonic\0", names: MAKER_PANASONIC_TAGS, start: 12 },
    { signature: "SONY DSC ", names: MAKER_SONY_TAGS, start: 12 },
    { signature: "SONY CAM ", names: MAKER_SONY_TAGS, start: 12 },
    { signature: "SONY MOBILE", names: MAKER_SONY_TAGS, start: 12 },
    { signature: "SEMC MS\0", names: MAKER_SONY_ERICSSON_TAGS, start: 20, order: 12 },
    { signature: "Apple iOS\0", names: MAKER_APPLE_TAGS, start: 14, order: 12, origin: 0 },
    { signature: "AOC\0", names: MAKER_PENTAX_TAGS, start: 6 },
    { signature: "PENTAX \0", names: MAKER_PENTAX_TAGS, start: 10, order: 8, origin: 0 },
    { signature: "SIGMA\0", model: /^sigma (sd1|.*(merrill|quattro))/i, names: MAKER_SIGMA2_TAGS, start: 10 },
    { signature: "SIGMA\0", names: MAKER_SIGMA_TAGS, start: 10 },
    { signature: "FOVEON\0", names: MAKER_SIGMA_TAGS, start: 10 },
    { signature: "QVC\0", names: MAKER_CASIO2_TAGS, start: 6 },
    { signature: "II*\0", model: /pixpro/i, names: MAKER_KODAK_TAGS, start: 8, bigEndian: false, origin: 0, padding: 2 },
    { signature: "MM\0*", model: /pixpro/i, names: MAKER_KODAK_TAGS, start: 8, bigEndian: true, origin: 0, padding: 2 },
    { signature: "II*\0", make: /kodak/i, names: MAKER_KODAK_TAGS, start: 8, bigEndian: false, origin: 0 },
    { signature: "MM\0*", make: /kodak/i, names: MAKER_KODAK_TAGS, start: 8, bigEndian: true, origin: 0 },
    { signature: "II", make: /kodak/i, names: MAKER_KODAK_Z981_TAGS, start: 2, bigEndian: false },
    { make: /^canon/i, names: MAKER_CANON_TAGS },
    { make: /^nikon/i, names: MAKER_NIKON_TAGS },
    { make: /minolta/i, names: MAKER_MINOLTA_TAGS },
    { make: /^sony/i, names: MAKER_SONY_TAGS },
    { make: /^samsung/i, names: MAKER_SAMSUNG_TAGS },
    { make: /^casio/i, names: MAKER_CASIO_TAGS },
    { make: /^(asahi|pentax)/i, names: MAKER_PENTAX2_TAGS },
    { make: /^dji/i, names: MAKER_DJI_TAGS },
    { make: /^nintendo/i, names: MAKER_NINTENDO_TAGS },
    { make: /kodak/i, names: MAKER_KODAK_TAGS }
];

// Tags in maker notes that refer to other directories, or contain them
const MAKER_NOTE_DIRECTORIES = new Map([
    [ MAKER_NIKON_TAGS, { 0x11: TIFF_TAGS } ],
    [ MAKER_SAMSUNG_TAGS, { 0x35: TIFF_TAGS } ],
    [ MAKER_LEICA_M9_TAGS, { 0x3000: MAKER_LEICA_M9_TAGS, 0x3100: MAKER_LEICA_M9_TAGS, 0x3400: MAKER_LEICA_M9_TAGS, 0x3900: MAKER_LEICA_M9_TAGS } ],
    [ MAKER_OLYMPUS_TAGS, {
        0x2010: MAKER_OLYMPUS_EQUIPMENT_TAGS, 0x2020: MAKER_OLYMPUS_SETTINGS_TAGS, 0x2030: MAKER_OLYMPUS_DEVELOPMENT_TAGS,
        0x2031: MAKER_OLYMPUS_DEVELOPMENT2_TAGS, 0x2040: MAKER_OLYMPUS_PROCESSING_TAGS, 0x2050: MAKER_OLYMPUS_FOCUS_TAGS, 0x3000: MAKER_OLYMPUS_RAW_TAGS
    } ]
]);

// Pairs of tags in maker notes with the position and size of a preview image
const MAKER_NOTE_PREVIEWS = new Map([
    [ MAKER_OLYMPUS_TAGS, [ [ 0x88, 0x89 ], [ 0x1036, 0x1037 ] ] ],
    [ MAKER_OLYMPUS_SETTINGS_TAGS, [ [ 0x101, 0x102 ] ] ],
    [ MAKER_MINOLTA_TAGS, [ [ 0x88, 0x89 ] ] ],
    [ MAKER_PENTAX_TAGS, [ [ 0x4, 0x3 ] ] ],
    [ MAKER_KODAK_Z981_TAGS, [ [ 0x4, 0x3 ] ] ],
    [ MAKER_SIGMA_TAGS, [ [ 0x1A, 0x1B ] ] ],
    [ MAKER_SIGMA2_TAGS, [ [ 0x1C, 0x1D ] ] ],
    [ MAKER_SONY_ERICSSON_TAGS, [ [ 0x201, 0x202 ] ] ]
]);
