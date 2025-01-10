/**
 * Handles Spotify OAuth and token management.Includes functions for generating 
 * authorization URLs, handling authorization codes, refreshing tokens, and 
 * fetching user profiles.
 */

const SpotifyWebApi = require("spotify-web-api-node");
require("dotenv").config();

// Initialize Spotify API client with credentials
const spotifyApi = new SpotifyWebApi({
  clientId: process.env.SPOTIFY_CLIENT_ID,
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
  redirectUri: process.env.SPOTIFY_REDIRECT_URI,
});

// Function to generate the authorization URL
function getAuthorizeURL() {
  const scopes = ["user-read-private", "playlist-modify-public", "playlist-modify-private"];
  return spotifyApi.createAuthorizeURL(scopes);
}

// Function to handle authorization code grant
async function handleAuthorizationCode(code) {
  try {
    const data = await spotifyApi.authorizationCodeGrant(code);
    const { access_token, refresh_token } = data.body;

    // Set the access and refresh tokens
    spotifyApi.setAccessToken(access_token);
    spotifyApi.setRefreshToken(refresh_token);

    return { accessToken: access_token, refreshToken: refresh_token };
  } catch (error) {
    console.error("Error during authorization code grant:", error);
    throw error;
  }
}

// Function to refresh the access token
async function refreshAccessToken() {
  try {
    const data = await spotifyApi.refreshAccessToken();
    const newAccessToken = data.body["access_token"];

    // Update the access token
    spotifyApi.setAccessToken(newAccessToken);

    return newAccessToken;
  } catch (error) {
    console.error("Error refreshing access token:", error);
    throw error;
  }
}

// Function to get the user's profile
async function getUserProfile(accessToken) {
  try {
    spotifyApi.setAccessToken(accessToken);
    const userData = await spotifyApi.getMe();
    return userData.body;
  } catch (error) {
    console.error("Error fetching user data:", error);
    throw error;
  }
}

// Export spotifyApi for use in features.js
module.exports = {
    spotifyApi,
    getAuthorizeURL,
    handleAuthorizationCode,
    refreshAccessToken,
    getUserProfile,
  };
  
