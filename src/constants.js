import GIT_SCHEDULE from './samples/GIT_all_sections.json' with { type: 'json' };

// Default fixture is the real GIT schedule (module "Gastrointestinal Tract", 12 sections A1-D3, 7 weeks, 317 sessions)
export const DEFAULT_SCHEDULE = GIT_SCHEDULE;
export { GIT_SCHEDULE };

// Default Theme matching the 1414x2000 reference designs (themeVersion: 3)
export const DEFAULT_THEME = {
  themeVersion: 3,
  name: "Medscope Official 1414x2000",

  // Page Geometry — measured from the Canva original
  // ("Copy of EGU section Template", design DAHU6ZmsMsk, page 1, 1123x1587)
  // scaled x1.2596 to the 1414x2000 canvas. Outer table frame is light
  // (#e8ecf1); internal dividers are navy (#041f4b).
  geometry: {
    pageSize: "A4", // "A4" | "A3" | "Custom"
    canvasWidth: 1414,
    canvasHeight: 2000,
    tableX: 50,
    tableY: 238,
    tableWidth: 1309,
    tableHeight: 1690,
    headerRowHeight: 90,
    tableBorderWidth: 4,
    tableBorderColor: "#e8ecf1",
    tableDividerColor: "#041f4b",
    tableBorderRadius: 8,
    tableInnerDividerWidth: 2,
    tableInnerDividerColor: "rgba(255, 255, 255, 0.6)",
    columnWidths: {
      day: 202,
      topic: 630,
      place: 246,
      time: 231
    },
    rowWeightRules: {
      offWeight: 1.25,
      minSessionWeight: 1.25
    },
    manualRowHeightOverrides: {} // e.g. { "Sat": 140 }
  },

  // Header Layout — positions from the Canva original (x1.2596).
  // Module/section titles are centred on the page (centre x707).
  headerLayout: {
    weekLabel: { x: 13, y: 2, width: 320, height: 128, visible: true },
    termLabel: { x: 25, y: 110, width: 250, height: 46, visible: true },
    moduleTitle: { x: 342, y: 15, width: 730, height: 133, visible: true },
    sectionLabel: { x: 342, y: 137, width: 730, height: 94, visible: true },
    qrCode: { x: 1048, y: 17, width: 140, height: 140, visible: true },
    logo: { x: 1181, y: 0, width: 233, height: 197, visible: true }
  },

  // Text Styles per Role — fonts, sizes and colours from the Canva original.
  // Fonts (verified against the design's own PDF export, which embeds
  // FredokaOne, Poppins-Bold, GrandHotel, LilitaOne, CanvaSans):
  //  module title = Poppins Bold, week/section/footer = Grand Hotel,
  //  table headers + days = Lilita One, everything else = Fredoka One.
  // Sizes are Canva px x1.2596. Navy text is #041f4b, gold is #e0c274.
  // Shadows are Canva's offset-copy shadows: gold/blue offset for the
  // script titles, a white 40% offset copy for header/day/topic text,
  // none for session titles, places, times and OFF.
  textStyles: {
    weekLabel: {
      fontFamily: "Grand Hotel",
      size: 107,
      weight: 400,
      color: "#e0c274",
      shadow: "5px 5px 0 rgba(55, 107, 194, 0.4)",
      underline: false,
      letterSpacing: "0px"
    },
    termLabel: {
      fontFamily: "Poppins",
      size: 39,
      weight: 700,
      color: "#ffffff",
      shadow: "0 0 10px rgba(255, 255, 255, 0.8)",
      underline: false,
      letterSpacing: "0px"
    },
    moduleTitle: {
      fontFamily: "Poppins",
      size: 111,
      weight: 800,
      color: "#041f4b",
      shadow: "0 0 14px #ffffff, 0 0 24px rgba(255, 255, 255, 0.9), 0 0 34px rgba(255, 255, 255, 0.6)",
      underline: false,
      letterSpacing: "0.01em"
    },
    sectionLabel: {
      fontFamily: "Grand Hotel",
      size: 79,
      weight: 400,
      color: "#e0c274",
      shadow: "4px 4px 0 rgba(224, 194, 116, 0.28)",
      underline: false,
      letterSpacing: "0px"
    },
    headerLabels: {
      fontFamily: "Lilita One",
      size: 66,
      weight: 400,
      color: "#041f4b",
      shadow: "2px 2px 0 rgba(255, 255, 255, 0.4)",
      underline: false,
      letterSpacing: "0px"
    },
    dayText: {
      fontFamily: "Lilita One",
      size: 40,
      weight: 400,
      color: "#041f4b",
      shadow: "2px 2px 0 rgba(255, 255, 255, 0.4)",
      underline: false,
      letterSpacing: "0px"
    },
    dayDate: {
      fontFamily: "Lilita One",
      size: 29,
      weight: 400,
      color: "#041f4b",
      shadow: "2px 2px 0 rgba(255, 255, 255, 0.4)",
      underline: false,
      letterSpacing: "0px",
      visible: true
    },
    sessionType: {
      fontFamily: "Fredoka",
      size: 39,
      weight: 600,
      color: "#e0c274",
      shadow: "none",
      underline: true,
      letterSpacing: "0px"
    },
    sessionSubject: {
      fontFamily: "Fredoka",
      size: 39,
      weight: 600,
      color: "#e0c274",
      shadow: "none",
      underline: false,
      letterSpacing: "0px"
    },
    topicLine: {
      fontFamily: "Fredoka",
      size: 28,
      weight: 600,
      color: "#041f4b",
      shadow: "2px 2px 0 rgba(255, 255, 255, 0.4)",
      underline: true,
      letterSpacing: "0px"
    },
    placeText: {
      fontFamily: "Fredoka",
      size: 50,
      weight: 600,
      color: "#041f4b",
      shadow: "none",
      underline: false,
      letterSpacing: "0px"
    },
    timeText: {
      fontFamily: "Fredoka",
      size: 44,
      weight: 600,
      color: "#041f4b",
      shadow: "none",
      underline: false,
      letterSpacing: "0px"
    },
    offText: {
      fontFamily: "Fredoka",
      size: 50,
      weight: 600,
      color: "#041f4b",
      shadow: "none",
      underline: false,
      letterSpacing: "0px"
    },
    recordedText: {
      fontFamily: "Fredoka",
      size: 50,
      weight: 600,
      color: "#e8ecf1",
      shadow: "none",
      underline: false,
      letterSpacing: "0px"
    },
    leaveText: {
      fontFamily: "Lilita One",
      size: 54,
      weight: 400,
      color: "#90f0e0",
      shadow: "2px 3px 0 rgba(0, 10, 40, 0.5)",
      underline: false,
      letterSpacing: "0px"
    },
    footerText: {
      fontFamily: "Grand Hotel",
      size: 47,
      weight: 400,
      color: "#ffffff",
      shadow: "0 0 10px rgba(255, 255, 255, 0.7), 0 2px 4px rgba(0, 0, 0, 0.8)",
      underline: false,
      letterSpacing: "0px"
    }
  },

  // Colors & Fills — from the Canva original (pixel-sampled + element data).
  // The table body is NOT a flat colour in Canva: it is a white silk
  // texture image at 53% opacity over the starry background
  // (public/assets/table-panel.png, extracted from the design's own PDF
  // export). contentCellBg stays as the flat fallback for exports that
  // cannot load the image.
  fills: {
    tableHeaderBg: "#e0c274",
    dayCellBg: "#acb6c3",
    contentCellBg: "rgba(154, 172, 196, 0.83)",
    contentCellBgImage: "./assets/table-panel.png",
    contentCellBgImageOpacity: 0.53
  },

  // Content Formats & Placeholders
  contentFormats: {
    timeFormat: "compact", // "compact" | "padded" | "12h_ampm"
    dayNameFormat: "full", // "full" | "short"
    dateFormat: "d/m", // "d/m" | "dd/mm" | "d MMM"
    sessionTypeLabels: {
      prac: "Practical.{n}",
      lec: "Lec.{n}",
      tut: "Tut.{n}"
    },
    titleGlyphs: {
      prefix: "=",
      separator: ">",
      prefixColor: "#000000",
      separatorColor: "#000000"
    },
    specialTexts: {
      off: "OFF",
      recordedPlace: "recorded",
      recordedTime: "",
      leaveDefault: "Study leave"
    },
    templates: {
      sectionLabel: "Group ({letter}) Section {number}",
      footerLeft: "Dr.Omar Medhat",
      footerRight: "Medscope Alex Medicine"
    }
  },

  // Background
  background: {
    type: "image", // "image" | "color"
    image: "./assets/bg.png",
    color: "#091228",
    fitMode: "100% 100%", // "100% 100%" | "cover" | "contain"
    position: "center",
    brightness: 1.0,
    darkenOverlay: 0.0
  },

  // Assets (Logo & QR & Custom Fonts)
  assets: {
    logoImage: "./assets/logo.png",
    showLogo: true,
    qrType: "image",
    qrImage: "./assets/qr.png",
    qrUrl: "https://t.me/medscope_mentors",
    showQr: true,
    customFonts: []
  },

  // Footer & Misc
  footer: {
    showPageNumber: true
  },

  // Legacy flat fields for backward compatibility
  canvasWidth: 1414,
  canvasHeight: 2000,
  pageSize: "A4",
  tableHeaderBg: "#e0c274",
  tableHeaderTextColor: "#041f4b",
  tableBorderColor: "#e8ecf1",
  tableDividerColor: "#041f4b",
  tableBorderWidth: 4,
  tableInnerDividerColor: "rgba(255, 255, 255, 0.6)",
  tableInnerDividerWidth: 2,
  dayCellBg: "#acb6c3",
  contentCellBg: "rgba(154, 172, 196, 0.83)",
  weekFont: "Grand Hotel",
  termFont: "Poppins",
  titleFont: "Poppins",
  titleColor: "#041f4b",
  titleGlow: "0 0 14px #ffffff, 0 0 24px rgba(255, 255, 255, 0.9), 0 0 34px rgba(255, 255, 255, 0.6)",
  sectionFont: "Grand Hotel",
  tableHeaderFont: "Lilita One",
  tableFont: "Lilita One",
  footerFont: "Grand Hotel",
  weekColor: "#e0c274",
  sectionColor: "#e0c274",
  typeLabelColor: "#e0c274",
  textColor: "#041f4b",
  textShadow: "2px 2px 0 rgba(255, 255, 255, 0.4)",
  leaveColor: "#90f0e0",
  bgImage: "./assets/bg.png",
  logoImage: "./assets/logo.png",
  showLogo: true,
  qrImage: "./assets/qr.png",
  showQr: true
};

export const GOOGLE_FONTS = [
  { label: "Grand Hotel (Calligraphic Script)", value: "Grand Hotel", type: "script" },
  { label: "Poppins (ExtraBold Sans)", value: "Poppins", type: "heading" },
  { label: "Lilita One (Heavy Rounded Display)", value: "Lilita One", type: "table" },
  { label: "Fredoka (Rounded Sans)", value: "Fredoka", type: "table" },
  { label: "Arimo (Clean Sans)", value: "Arimo", type: "table" },
  { label: "Baloo 2 (ExtraBold Rounded)", value: "Baloo 2", type: "table" },
  { label: "Dancing Script (Cursive Script)", value: "Dancing Script", type: "script" },
  { label: "Caveat (Handwritten Script)", value: "Caveat", type: "script" },
  { label: "Pacifico (Casual Script)", value: "Pacifico", type: "script" },
  { label: "Outfit (Geometric Sans)", value: "Outfit", type: "heading" },
  { label: "Montserrat (Classic Sans)", value: "Montserrat", type: "heading" },
  { label: "Inter (Neutral Sans)", value: "Inter", type: "sans" }
];
