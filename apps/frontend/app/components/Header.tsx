import { LogoutButton } from "@/app/components/LogoutButton";
import { Box, Typography } from "@mui/material";

export const Header = () => {
  return (
    <Box component="header" className="app-header">
      <Typography
        variant="h5"
        component="h1"
        sx={{ fontSize: { xs: 17, sm: 20 }, lineHeight: 1.4, m: 0 }}
      >
        Hromadná AI analýza akademických prací
      </Typography>
      <LogoutButton />
    </Box>
  );
};
