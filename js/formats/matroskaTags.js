/*
 Copyright (c) 2026 Dmitry Brant.
 http://dmitrybrant.com

 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at

 http://www.apache.org/licenses/LICENSE-2.0

 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License.
 */

/*
 The elements of Matroska and WebM files, from the official schema (RFC 9559). Each has a name, a
 type, and optionally the meaning of its values. The first letter of the type is how it's stored:

 m    master (contains other elements)
 u    unsigned integer
 i    signed integer
 f    floating point
 s    text
 b    binary
 d    date

 The second letter, if any, is for how to display it:

 t    time, in units of the segment's TimestampScale
 r    the same, but for a length of time
 c    time in nanoseconds
 n    the same, but for a length of time
 p    position, relative to the start of the segment's data
 y    yes or no
 */
const MATROSKA_ELEMENTS = {
    0x1A45DFA3: [ "EBML", "m" ],
    0x4286: [ "EBMLVersion", "u" ], 0x42F7: [ "EBMLReadVersion", "u" ], 0x42F2: [ "EBMLMaxIDLength", "u" ], 0x42F3: [ "EBMLMaxSizeLength", "u" ],
    0x4282: [ "DocType", "s" ], 0x4287: [ "DocTypeVersion", "u" ], 0x4285: [ "DocTypeReadVersion", "u" ],
    0x4281: [ "DocTypeExtension", "m" ],
    0x4283: [ "DocTypeExtensionName", "s" ], 0x4284: [ "DocTypeExtensionVersion", "u" ], 0xEC: [ "Void", "b" ], 0xBF: [ "CRC-32", "b" ],
    0x18538067: [ "Segment", "m" ],
    0x114D9B74: [ "SeekHead", "m" ],
    0x4DBB: [ "Seek", "m" ],
    0x53AB: [ "SeekID", "b" ], 0x53AC: [ "SeekPosition", "up" ],
    0x1549A966: [ "Info", "m" ],
    0x73A4: [ "SegmentUUID", "b" ], 0x7384: [ "SegmentFilename", "s" ], 0x3CB923: [ "PrevUUID", "b" ], 0x3C83AB: [ "PrevFilename", "s" ],
    0x3EB923: [ "NextUUID", "b" ], 0x3E83BB: [ "NextFilename", "s" ], 0x4444: [ "SegmentFamily", "b" ],
    0x6924: [ "ChapterTranslate", "m" ],
    0x69A5: [ "ChapterTranslateID", "b" ], 0x69BF: [ "ChapterTranslateCodec", "u" ], 0x69FC: [ "ChapterTranslateEditionUID", "u" ],
    0x2AD7B1: [ "TimestampScale", "u" ], 0x4489: [ "Duration", "ft" ], 0x4461: [ "DateUTC", "d" ], 0x7BA9: [ "Title", "s" ], 0x4D80: [ "MuxingApp", "s" ],
    0x5741: [ "WritingApp", "s" ],
    0x1F43B675: [ "Cluster", "m" ],
    0xE7: [ "Timestamp", "ut" ],
    0x5854: [ "SilentTracks", "m" ],
    0x58D7: [ "SilentTrackNumber", "u" ], 0xA7: [ "Position", "up" ], 0xAB: [ "PrevSize", "u" ], 0xA3: [ "SimpleBlock", "b" ],
    0xA0: [ "BlockGroup", "m" ],
    0xA1: [ "Block", "b" ], 0xA2: [ "BlockVirtual", "b" ],
    0x75A1: [ "BlockAdditions", "m" ],
    0xA6: [ "BlockMore", "m" ],
    0xA5: [ "BlockAdditional", "b" ], 0xEE: [ "BlockAddID", "u" ], 0x9B: [ "BlockDuration", "ur" ], 0xFA: [ "ReferencePriority", "u" ],
    0xFB: [ "ReferenceBlock", "ir" ], 0xFD: [ "ReferenceVirtual", "i" ], 0xA4: [ "CodecState", "b" ], 0x75A2: [ "DiscardPadding", "in" ],
    0x8E: [ "Slices", "m" ],
    0xE8: [ "TimeSlice", "m" ],
    0xCC: [ "LaceNumber", "u" ], 0xCD: [ "FrameNumber", "u" ], 0xCB: [ "BlockAdditionID", "u" ], 0xCE: [ "Delay", "u" ], 0xCF: [ "SliceDuration", "u" ],
    0xC8: [ "ReferenceFrame", "m" ],
    0xC9: [ "ReferenceOffset", "u" ], 0xCA: [ "ReferenceTimestamp", "u" ], 0xAF: [ "EncryptedBlock", "b" ],
    0x1654AE6B: [ "Tracks", "m" ],
    0xAE: [ "TrackEntry", "m" ],
    0xD7: [ "TrackNumber", "u" ], 0x73C5: [ "TrackUID", "u" ],
    0x83: [ "TrackType", "u", { 1: "video", 2: "audio", 3: "complex", 16: "logo", 17: "subtitle", 18: "buttons", 32: "control", 33: "metadata" } ],
    0xB9: [ "FlagEnabled", "uy" ], 0x88: [ "FlagDefault", "uy" ], 0x55AA: [ "FlagForced", "uy" ], 0x55AB: [ "FlagHearingImpaired", "uy" ],
    0x55AC: [ "FlagVisualImpaired", "uy" ], 0x55AD: [ "FlagTextDescriptions", "uy" ], 0x55AE: [ "FlagOriginal", "uy" ], 0x55AF: [ "FlagCommentary", "uy" ],
    0x9C: [ "FlagLacing", "uy" ], 0x6DE7: [ "MinCache", "u" ], 0x6DF8: [ "MaxCache", "u" ], 0x23E383: [ "DefaultDuration", "un" ],
    0x234E7A: [ "DefaultDecodedFieldDuration", "un" ], 0x23314F: [ "TrackTimestampScale", "f" ], 0x537F: [ "TrackOffset", "i" ],
    0x55EE: [ "MaxBlockAdditionID", "u" ],
    0x41E4: [ "BlockAdditionMapping", "m" ],
    0x41F0: [ "BlockAddIDValue", "u" ], 0x41A4: [ "BlockAddIDName", "s" ], 0x41E7: [ "BlockAddIDType", "u" ], 0x41ED: [ "BlockAddIDExtraData", "b" ],
    0x536E: [ "Name", "s" ], 0x22B59C: [ "Language", "s" ], 0x22B59D: [ "LanguageBCP47", "s" ], 0x86: [ "CodecID", "s" ], 0x63A2: [ "CodecPrivate", "b" ],
    0x258688: [ "CodecName", "s" ], 0x7446: [ "AttachmentLink", "u" ], 0x3A9697: [ "CodecSettings", "s" ], 0x3B4040: [ "CodecInfoURL", "s" ],
    0x26B240: [ "CodecDownloadURL", "s" ], 0xAA: [ "CodecDecodeAll", "uy" ], 0x6FAB: [ "TrackOverlay", "u" ], 0x56AA: [ "CodecDelay", "un" ],
    0x56BB: [ "SeekPreRoll", "un" ],
    0x6624: [ "TrackTranslate", "m" ],
    0x66A5: [ "TrackTranslateTrackID", "b" ], 0x66BF: [ "TrackTranslateCodec", "u" ], 0x66FC: [ "TrackTranslateEditionUID", "u" ],
    0xE0: [ "Video", "m" ],
    0x9A: [ "FlagInterlaced", "u", { 0: "undetermined", 1: "interlaced", 2: "progressive" } ],
    0x9D: [ "FieldOrder", "u", { 0: "progressive", 1: "tff", 2: "undetermined", 6: "bff", 9: "tff (interleaved)", 14: "bff (interleaved)" } ],
    0x53B8: [ "StereoMode", "u", { 0: "mono", 1: "side by side (left eye first)", 2: "top - bottom (right eye is first)", 3: "top - bottom (left eye is first)",
        4: "checkerboard (right eye is first)", 5: "checkerboard (left eye is first)", 6: "row interleaved (right eye is first)",
        7: "row interleaved (left eye is first)", 8: "column interleaved (right eye is first)", 9: "column interleaved (left eye is first)",
        10: "anaglyph (cyan/red)", 11: "side by side (right eye first)", 12: "anaglyph (green/magenta)", 13: "both eyes laced in one Block (left eye is first)",
        14: "both eyes laced in one Block (right eye is first)" } ],
    0x53C0: [ "AlphaMode", "u", { 0: "none", 1: "present" } ], 0x53B9: [ "OldStereoMode", "u", { 0: "mono", 1: "right eye", 2: "left eye", 3: "both eyes" } ],
    0xB0: [ "PixelWidth", "u" ], 0xBA: [ "PixelHeight", "u" ], 0x54AA: [ "PixelCropBottom", "u" ], 0x54BB: [ "PixelCropTop", "u" ],
    0x54CC: [ "PixelCropLeft", "u" ], 0x54DD: [ "PixelCropRight", "u" ], 0x54B0: [ "DisplayWidth", "u" ], 0x54BA: [ "DisplayHeight", "u" ],
    0x54B2: [ "DisplayUnit", "u", { 0: "pixels", 1: "centimeters", 2: "inches", 3: "display aspect ratio", 4: "unknown" } ],
    0x54B3: [ "AspectRatioType", "u", { 0: "free resizing", 1: "keep aspect ratio", 2: "fixed" } ], 0x2EB524: [ "UncompressedFourCC", "b" ],
    0x2FB523: [ "GammaValue", "f" ], 0x2383E3: [ "FrameRate", "f" ],
    0x55B0: [ "Colour", "m" ],
    0x55B1: [ "MatrixCoefficients", "u", { 0: "Identity", 1: "ITU-R BT.709", 2: "unspecified", 3: "reserved", 4: "US FCC 73.682", 5: "ITU-R BT.470BG",
        6: "SMPTE 170M", 7: "SMPTE 240M", 8: "YCoCg", 9: "BT2020 Non-constant Luminance", 10: "BT2020 Constant Luminance", 11: "SMPTE ST 2085",
        12: "Chroma-derived Non-constant Luminance", 13: "Chroma-derived Constant Luminance", 14: "ITU-R BT.2100-0" } ],
    0x55B2: [ "BitsPerChannel", "u" ], 0x55B3: [ "ChromaSubsamplingHorz", "u" ], 0x55B4: [ "ChromaSubsamplingVert", "u" ], 0x55B5: [ "CbSubsamplingHorz", "u" ],
    0x55B6: [ "CbSubsamplingVert", "u" ], 0x55B7: [ "ChromaSitingHorz", "u", { 0: "unspecified", 1: "left collocated", 2: "half" } ],
    0x55B8: [ "ChromaSitingVert", "u", { 0: "unspecified", 1: "top collocated", 2: "half" } ],
    0x55B9: [ "Range", "u", { 0: "unspecified", 1: "broadcast range", 2: "full range (no clipping)",
        3: "defined by MatrixCoefficients / TransferCharacteristics" } ],
    0x55BA: [ "TransferCharacteristics", "u", { 0: "reserved", 1: "ITU-R BT.709", 2: "unspecified", 3: "reserved2", 4: "Gamma 2.2 curve - BT.470M",
        5: "Gamma 2.8 curve - BT.470BG", 6: "SMPTE 170M", 7: "SMPTE 240M", 8: "Linear", 9: "Log", 10: "Log Sqrt", 11: "IEC 61966-2-4",
        12: "ITU-R BT.1361 Extended Colour Gamut", 13: "IEC 61966-2-1", 14: "ITU-R BT.2020 10 bit", 15: "ITU-R BT.2020 12 bit",
        16: "ITU-R BT.2100 Perceptual Quantization", 17: "SMPTE ST 428-1", 18: "ARIB STD-B67 (HLG)" } ],
    0x55BB: [ "Primaries", "u", { 0: "reserved", 1: "ITU-R BT.709", 2: "unspecified", 3: "reserved2", 4: "ITU-R BT.470M", 5: "ITU-R BT.470BG - BT.601 625",
        6: "ITU-R BT.601 525 - SMPTE 170M", 7: "SMPTE 240M", 8: "FILM", 9: "ITU-R BT.2020", 10: "SMPTE ST 428-1", 11: "SMPTE RP 432-2", 12: "SMPTE EG 432-2",
        22: "EBU Tech. 3213-E - JEDEC P22 phosphors" } ],
    0x55BC: [ "MaxCLL", "u" ], 0x55BD: [ "MaxFALL", "u" ],
    0x55D0: [ "MasteringMetadata", "m" ],
    0x55D1: [ "PrimaryRChromaticityX", "f" ], 0x55D2: [ "PrimaryRChromaticityY", "f" ], 0x55D3: [ "PrimaryGChromaticityX", "f" ],
    0x55D4: [ "PrimaryGChromaticityY", "f" ], 0x55D5: [ "PrimaryBChromaticityX", "f" ], 0x55D6: [ "PrimaryBChromaticityY", "f" ],
    0x55D7: [ "WhitePointChromaticityX", "f" ], 0x55D8: [ "WhitePointChromaticityY", "f" ], 0x55D9: [ "LuminanceMax", "f" ], 0x55DA: [ "LuminanceMin", "f" ],
    0x7670: [ "Projection", "m" ],
    0x7671: [ "ProjectionType", "u", { 0: "rectangular", 1: "equirectangular", 2: "cubemap", 3: "mesh" } ], 0x7672: [ "ProjectionPrivate", "b" ],
    0x7673: [ "ProjectionPoseYaw", "f" ], 0x7674: [ "ProjectionPosePitch", "f" ], 0x7675: [ "ProjectionPoseRoll", "f" ],
    0xE1: [ "Audio", "m" ],
    0xB5: [ "SamplingFrequency", "f" ], 0x78B5: [ "OutputSamplingFrequency", "f" ], 0x9F: [ "Channels", "u" ], 0x7D7B: [ "ChannelPositions", "b" ],
    0x6264: [ "BitDepth", "u" ],
    0x52F1: [ "Emphasis", "u", { 0: "No emphasis", 1: "CD audio", 2: "reserved", 3: "CCIT J.17", 4: "FM 50", 5: "FM 75", 10: "Phono RIAA", 11: "Phono IEC N78",
        12: "Phono TELDEC", 13: "Phono EMI", 14: "Phono Columbia LP", 15: "Phono LONDON", 16: "Phono NARTB" } ],
    0xE2: [ "TrackOperation", "m" ],
    0xE3: [ "TrackCombinePlanes", "m" ],
    0xE4: [ "TrackPlane", "m" ],
    0xE5: [ "TrackPlaneUID", "u" ], 0xE6: [ "TrackPlaneType", "u", { 0: "left eye", 1: "right eye", 2: "background" } ],
    0xE9: [ "TrackJoinBlocks", "m" ],
    0xED: [ "TrackJoinUID", "u" ], 0xC0: [ "TrickTrackUID", "u" ], 0xC1: [ "TrickTrackSegmentUID", "b" ], 0xC6: [ "TrickTrackFlag", "u" ],
    0xC7: [ "TrickMasterTrackUID", "u" ], 0xC4: [ "TrickMasterTrackSegmentUID", "b" ],
    0x6D80: [ "ContentEncodings", "m" ],
    0x6240: [ "ContentEncoding", "m" ],
    0x5031: [ "ContentEncodingOrder", "u" ], 0x5032: [ "ContentEncodingScope", "u" ],
    0x5033: [ "ContentEncodingType", "u", { 0: "Compression", 1: "Encryption" } ],
    0x5034: [ "ContentCompression", "m" ],
    0x4254: [ "ContentCompAlgo", "u", { 0: "zlib", 1: "bzlib", 2: "lzo1x", 3: "Header Stripping", 4: "Zstandard" } ], 0x4255: [ "ContentCompSettings", "b" ],
    0x5035: [ "ContentEncryption", "m" ],
    0x47E1: [ "ContentEncAlgo", "u", { 0: "Not encrypted", 1: "DES", 2: "3DES", 3: "Twofish", 4: "Blowfish", 5: "AES" } ], 0x47E2: [ "ContentEncKeyID", "b" ],
    0x47E7: [ "ContentEncAESSettings", "m" ],
    0x47E8: [ "AESSettingsCipherMode", "u", { 1: "AES-CTR", 2: "AES-CBC" } ], 0x47E3: [ "ContentSignature", "b" ], 0x47E4: [ "ContentSigKeyID", "b" ],
    0x47E5: [ "ContentSigAlgo", "u", { 0: "Not signed", 1: "RSA" } ], 0x47E6: [ "ContentSigHashAlgo", "u", { 0: "Not signed", 1: "SHA1-160", 2: "MD5" } ],
    0x1C53BB6B: [ "Cues", "m" ],
    0xBB: [ "CuePoint", "m" ],
    0xB3: [ "CueTime", "ut" ],
    0xB7: [ "CueTrackPositions", "m" ],
    0xF7: [ "CueTrack", "u" ], 0xF1: [ "CueClusterPosition", "up" ], 0xF0: [ "CueRelativePosition", "u" ], 0xB2: [ "CueDuration", "ur" ],
    0x5378: [ "CueBlockNumber", "u" ], 0xEA: [ "CueCodecState", "up" ],
    0xDB: [ "CueReference", "m" ],
    0x96: [ "CueRefTime", "u" ], 0x97: [ "CueRefCluster", "u" ], 0x535F: [ "CueRefNumber", "u" ], 0xEB: [ "CueRefCodecState", "u" ],
    0x1941A469: [ "Attachments", "m" ],
    0x61A7: [ "AttachedFile", "m" ],
    0x467E: [ "FileDescription", "s" ], 0x466E: [ "FileName", "s" ], 0x4660: [ "FileMediaType", "s" ], 0x465C: [ "FileData", "b" ], 0x46AE: [ "FileUID", "u" ],
    0x4675: [ "FileReferral", "b" ], 0x4661: [ "FileUsedStartTime", "u" ], 0x4662: [ "FileUsedEndTime", "u" ],
    0x1043A770: [ "Chapters", "m" ],
    0x45B9: [ "EditionEntry", "m" ],
    0x45BC: [ "EditionUID", "u" ], 0x45BD: [ "EditionFlagHidden", "uy" ], 0x45DB: [ "EditionFlagDefault", "uy" ], 0x45DD: [ "EditionFlagOrdered", "uy" ],
    0x4520: [ "EditionDisplay", "m" ],
    0x4521: [ "EditionString", "s" ], 0x45E4: [ "EditionLanguageBCP47", "s" ],
    0xB6: [ "ChapterAtom", "m" ],
    0x73C4: [ "ChapterUID", "u" ], 0x5654: [ "ChapterStringUID", "s" ], 0x91: [ "ChapterTimeStart", "uc" ], 0x92: [ "ChapterTimeEnd", "uc" ],
    0x98: [ "ChapterFlagHidden", "uy" ], 0x4598: [ "ChapterFlagEnabled", "uy" ], 0x6E67: [ "ChapterSegmentUUID", "b" ],
    0x4588: [ "ChapterSkipType", "u", { 0: "No Skipping", 1: "Opening Credits", 2: "End Credits", 3: "Recap", 4: "Next Preview", 5: "Preview", 6: "Advertisement",
        7: "Intermission" } ],
    0x6EBC: [ "ChapterSegmentEditionUID", "u" ], 0x63C3: [ "ChapterPhysicalEquiv", "u" ],
    0x8F: [ "ChapterTrack", "m" ],
    0x89: [ "ChapterTrackUID", "u" ],
    0x80: [ "ChapterDisplay", "m" ],
    0x85: [ "ChapString", "s" ], 0x437C: [ "ChapLanguage", "s" ], 0x437D: [ "ChapLanguageBCP47", "s" ], 0x437E: [ "ChapCountry", "s" ],
    0x6944: [ "ChapProcess", "m" ],
    0x6955: [ "ChapProcessCodecID", "u", { 0: "Matroska Script", 1: "DVD-menu" } ], 0x450D: [ "ChapProcessPrivate", "b" ],
    0x6911: [ "ChapProcessCommand", "m" ],
    0x6922: [ "ChapProcessTime", "u", { 0: "during the whole chapter", 1: "before starting playback", 2: "after playback of the chapter" } ],
    0x6933: [ "ChapProcessData", "b" ],
    0x1254C367: [ "Tags", "m" ],
    0x7373: [ "Tag", "m" ],
    0x63C0: [ "Targets", "m" ],
    0x68CA: [ "TargetTypeValue", "u", { 10: "SHOT", 20: "SUBTRACK / MOVEMENT / SCENE", 30: "TRACK / SONG / CHAPTER", 40: "PART / SESSION",
        50: "ALBUM / OPERA / CONCERT / MOVIE / EPISODE", 60: "EDITION / ISSUE / VOLUME / OPUS / SEASON / SEQUEL", 70: "COLLECTION" } ],
    0x63CA: [ "TargetType", "s" ], 0x63C5: [ "TagTrackUID", "u" ], 0x63C9: [ "TagEditionUID", "u" ], 0x63C4: [ "TagChapterUID", "u" ],
    0x63C6: [ "TagAttachmentUID", "u" ], 0x63C7: [ "TagBlockAddIDValue", "u" ],
    0x67C8: [ "SimpleTag", "m" ],
    0x45A3: [ "TagName", "s" ], 0x447A: [ "TagLanguage", "s" ], 0x447B: [ "TagLanguageBCP47", "s" ], 0x4484: [ "TagDefault", "uy" ],
    0x44B4: [ "TagDefaultBogus", "uy" ], 0x4487: [ "TagString", "s" ], 0x4485: [ "TagBinary", "b" ]
};
