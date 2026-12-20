import { createTheme } from "@mui/material";

const ink = "#292b35";
const border = "#dcdde6";
const primary = "#2463eb";
const glassBorder = {
  content: '""',
  position: "absolute" as const,
  inset: -1,
  padding: "2px",
  borderRadius: "inherit",
  background: "var(--glass-border)",
  WebkitMask:
    "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
  mask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
  WebkitMaskComposite: "xor",
  maskComposite: "exclude",
  pointerEvents: "none" as const,
};
export const theme = createTheme({
  palette: {
    mode: "light",
    primary: { main: primary },
    secondary: { main: "#7550ba" },
    background: { default: "#f0eef7", paper: "#ffffff" },
    text: { primary: ink, secondary: "#686b79" },
    divider: border,
    error: { main: "#b32c3c" },
    warning: { main: "#895600" },
    success: { main: "#24734c" },
    info: { main: "#2463c4" },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    fontSize: 16,
    h1: {
      fontSize: "clamp(1.75rem, 3vw, 2.25rem)",
      fontWeight: 600,
      lineHeight: 1.25,
      letterSpacing: "-.04em",
    },
    h2: { fontSize: "1.75rem", fontWeight: 600, letterSpacing: "-.035em" },
    h3: {
      fontSize: "1.375rem",
      fontWeight: 600,
      lineHeight: 1.35,
      letterSpacing: "-.025em",
    },
    h4: { fontSize: "1.125rem", fontWeight: 600, lineHeight: 1.4 },
    h5: { fontSize: "1.25rem", fontWeight: 600, letterSpacing: "-.025em" },
    h6: { fontSize: "1.125rem", fontWeight: 600 },
    subtitle1: { fontSize: "1rem", fontWeight: 600 },
    body1: { fontSize: "1rem", lineHeight: 1.65 },
    body2: { fontSize: ".875rem", lineHeight: 1.6 },
    caption: { fontSize: ".875rem" },
    overline: { fontSize: ".875rem" },
    button: { fontSize: ".9375rem", fontWeight: 600, textTransform: "none" },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: { color: ink },
        "::selection": { backgroundColor: "#cbdcff", color: ink },
      },
    },
    MuiButtonBase: {
      styleOverrides: {
        root: {
          "&.Mui-focusVisible": {
            outline: "3px solid #8aafff",
            outlineOffset: 3,
          },
        },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          minHeight: 48,
          borderRadius: 10,
          padding: "10px 18px",
          whiteSpace: "normal",
        },
        outlined: {
          borderColor: border,
          color: ink,
          backgroundColor: "#ffffffb3",
          "&:hover": { borderColor: "#a9bfe9", backgroundColor: "#f2f6ff" },
        },
        contained: {
          background: "linear-gradient(180deg, #4385fa, #2463eb)",
          boxShadow: "0 4px 12px #2463eb26, inset 0 1px 0 #ffffff40",
          "&:hover": {
            background: "linear-gradient(180deg, #3479ed, #1d55d0)",
          },
          "&.Mui-disabled": {
            background: "#e4e8f1",
            color: "#717989",
            boxShadow: "none",
          },
        },
        sizeSmall: { fontSize: ".875rem", minHeight: 36, padding: "6px 12px" },
      },
    },
    MuiTextField: {
      defaultProps: {
        variant: "outlined",
        slotProps: { inputLabel: { shrink: true } },
      },
    },
    MuiInputLabel: {
      styleOverrides: {
        root: {
          position: "relative",
          transform: "none",
          maxWidth: "100%",
          marginBottom: 10,
          fontSize: ".875rem",
          fontWeight: 600,
          lineHeight: "20px",
          color: ink,
        },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 10,
          backgroundColor: "#ffffffbf",
          "&:hover .MuiOutlinedInput-notchedOutline": {
            borderColor: "#acb8d3",
          },
          "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
            borderColor: primary,
            borderWidth: 1,
          },
          "&.Mui-focused": { boxShadow: "0 0 0 3px #2463eb1a" },
        },
        input: { padding: "13px 15px", fontSize: "1rem" },
        multiline: { padding: 15, "& textarea": { padding: 0 } },
        notchedOutline: {
          borderColor: border,
          top: 0,
          "& legend": { display: "none" },
        },
      },
    },
    MuiFormHelperText: {
      styleOverrides: {
        root: { marginLeft: 0, marginTop: 8, fontSize: ".875rem" },
      },
    },
    MuiNativeSelect: {
      styleOverrides: { icon: { color: "#686b79", right: 12 } },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: { backgroundImage: "none" },
        outlined: {
          position: "relative",
          borderColor: "transparent",
          borderRadius: 14,
          backgroundColor: "#ffffffb8",
          backdropFilter: "blur(15px)",
          boxShadow: "0 2px 12px #40356d0a, inset 0 1px 0 #ffffff66",
          "&::after": glassBorder,
        },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: {
          borderRadius: 24,
          position: "relative",
          border: "1px solid transparent",
          "&::after": glassBorder,
          backgroundColor: "#fafafff5",
          backdropFilter: "blur(38px)",
          boxShadow: "0 30px 100px #24204b40",
          margin: 16,
          maxHeight: "calc(100% - 32px)",
        },
      },
    },
    MuiBackdrop: {
      styleOverrides: {
        root: { backgroundColor: "#20243c66", backdropFilter: "blur(8px)" },
      },
    },
    MuiDialogTitle: {
      styleOverrides: { root: { padding: "24px", flexWrap: "wrap" } },
    },
    MuiDialogContent: {
      styleOverrides: { root: { padding: "24px", overflowWrap: "anywhere" } },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: { padding: "16px 24px", borderTop: `1px solid ${border}` },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: 8, fontSize: ".875rem", fontWeight: 500 },
      },
    },
    MuiAccordion: {
      styleOverrides: {
        root: {
          borderRadius: "14px !important",
          overflow: "hidden",
          background: "#ffffffd9",
          "&::before": { display: "none" },
          "&.Mui-expanded": { margin: "12px 0" },
        },
      },
    },
    MuiAccordionSummary: {
      styleOverrides: {
        root: { minHeight: 64, padding: "0 20px" },
        content: { minWidth: 0 },
      },
    },
    MuiAccordionDetails: {
      styleOverrides: { root: { padding: "8px 20px 24px" } },
    },
    MuiAlert: {
      styleOverrides: {
        root: {
          borderRadius: 12,
          fontSize: ".875rem",
          overflowWrap: "anywhere",
        },
      },
    },
    MuiTooltip: {
      styleOverrides: { tooltip: { fontSize: ".875rem", borderRadius: 8 } },
    },
  },
});
