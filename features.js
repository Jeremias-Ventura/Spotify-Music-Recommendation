/**
 * Handles feature logic for the Spotify API integration. Includes functionality 
 * for discovering related artists and recommended tracks.
 */

const { spotifyApi } = require("./oauth");

// Function to introduce a delay
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Feature for recommendations based on related artists
async function discoverRelatedArtists({ artist, playlistName, description, publicStatus }) {
  try {
    // 1. Create the Playlist
    const playlistData = await spotifyApi.createPlaylist(playlistName, {
      description: description,
      public: publicStatus,
    });
    const playlistId = playlistData.body.id;

    // 2. Find the Artist
    const searchResult = await spotifyApi.searchArtists(artist);
    const artistId = searchResult.body.artists.items[0]?.id;

    if (!artistId) {
      throw new Error("Artist not found.");
    }

    // 3. Get the Related Artists (limit to 15)
    const relatedArtistsData = await spotifyApi.getArtistRelatedArtists(artistId);
    const limitedRelatedArtists = relatedArtistsData.body.artists.slice(0, 15);

    // 4. Get Related Artists' Top Tracks
    const topTracksResults = [];
    for (const artist of limitedRelatedArtists) {
      const result = await spotifyApi.getArtistTopTracks(artist.id, "US");
      const top5Tracks = result.body.tracks.slice(0, 5); // Limit to top 5 tracks
      topTracksResults.push(...top5Tracks); // Flatten into a single array
      await delay(2000); // Delay to avoid rate limits
    }

    // 5. Collect track URIs
    const songURIs = topTracksResults.map((track) => track.uri);

    // 6. Add the tracks to the playlist
    await spotifyApi.addTracksToPlaylist(playlistId, songURIs);

    return { message: "Playlist created and tracks added successfully!" };
  } catch (error) {
    console.error("Error in discoverRelatedArtists:", error);
    throw error;
  }
}

// Feature for recommendations based on tracks
async function discoverRecommendedTracks({
  artist1,
  artist2,
  track1,
  track2,
  genres,
  playlistName,
  description,
  publicStatus,
}) {
  try {
    // 1. Create the Playlist
    const playlistData = await spotifyApi.createPlaylist(playlistName, {
      description: description,
      public: publicStatus,
    });
    const playlistId = playlistData.body.id;

    // 2. Search for Artists and Tracks
    const artistId1 = (await spotifyApi.searchArtists(artist1)).body.artists.items[0]?.id;
    const artistId2 = (await spotifyApi.searchArtists(artist2)).body.artists.items[0]?.id;
    const trackId1 = (await spotifyApi.searchTracks(track1)).body.tracks.items[0]?.id;
    const trackId2 = (await spotifyApi.searchTracks(track2)).body.tracks.items[0]?.id;

    if (!artistId1 || !artistId2 || !trackId1 || !trackId2) {
      throw new Error("Artists or tracks not found.");
    }

    // 3. Fetch audio features for each track
    const audioFeatures1 = await spotifyApi.getAudioFeaturesForTrack(trackId1);
    const audioFeatures2 = await spotifyApi.getAudioFeaturesForTrack(trackId2);

    const minDanceability = Math.max(0, Math.min(audioFeatures1.body.danceability, audioFeatures2.body.danceability) - 0.075);
    const maxDanceability = Math.min(1, Math.max(audioFeatures1.body.danceability, audioFeatures2.body.danceability) + 0.075);

    // 4. Get Recommendations
    const trackRecommendation = await spotifyApi.getRecommendations({
      seed_artists: [artistId1, artistId2],
      seed_tracks: [trackId1, trackId2],
      seed_genres: genres,
      min_danceability: minDanceability,
      max_danceability: maxDanceability,
      limit: 20,
    });

    // 5. Collect track URIs
    const songURIs = trackRecommendation.body.tracks.map((track) => track.uri);

    // 6. Add tracks to the playlist
    await spotifyApi.addTracksToPlaylist(playlistId, songURIs);

    return { message: "Playlist created and tracks added successfully!" };
  } catch (error) {
    console.error("Error in discoverRecommendedTracks:", error);
    throw error;
  }
}

module.exports = {
  discoverRelatedArtists,
  discoverRecommendedTracks,
};
