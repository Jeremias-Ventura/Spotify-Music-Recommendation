/**
 * Handles server routes for Spotify OAuth and features likerelated artist 
 * discovery and track recommendations.
 */


const express = require("express");
const { 
  getAuthorizeURL, 
  handleAuthorizationCode, 
  getUserProfile 
} = require("./oauth");
const { 
  discoverRelatedArtists, 
  discoverRecommendedTracks 
} = require("./features");

const app = express();
const PORT = 3000;

app.use(express.json());

// Route to redirect the user to Spotify login
app.get("/login", (req, res) => {
  const authorizeURL = getAuthorizeURL();
  res.redirect(authorizeURL);
});

// Route to handle Spotify callback
app.get("/callback", async (req, res) => {
  const code = req.query.code || null;
  if (!code) {
    return res.redirect("/error");
  }

  try {
    const { accessToken } = await handleAuthorizationCode(code);
    res.send("Authentication successful! Access token set.");
  } catch (error) {
    res.status(500).send("Error during authentication.");
  }
});

// Route to fetch the user's profile
app.get("/me", async (req, res) => {
  try {
    const userProfile = await getUserProfile();
    res.json(userProfile);
  } catch (error) {
    res.status(500).send("Failed to fetch user profile.");
  }
});

// Route for related artists
app.post("/discover/related-artists", async (req, res) => {
  try {
    const response = await discoverRelatedArtists(req.body);
    res.json(response);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Route for recommended tracks
app.post("/discover/recommended-tracks", async (req, res) => {
  try {
    const response = await discoverRecommendedTracks(req.body);
    res.json(response);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Start the server
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
