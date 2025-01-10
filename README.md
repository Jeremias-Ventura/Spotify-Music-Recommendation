# **Spotify Music Recommendation Project**

This project uses Spotify's API to create playlists based on song and artist recommendations. It uses `Node.js` for backend development and `Postman` for testing API requests.

## **IMPORTANT**

This project is **not fully functional** due to [recent changes](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api) in Spotify's API policies, which limit access to certain endpoints. As a result, the actual music recommendation features do not work.

Although it’s not fully operational, I hope this project can still be helpful for anyone interested in Spotify API development or learning about API integrations in general.

## **Features**

- **Artist-Based Recommendations:** Create playlists by finding related artists and their top tracks.
- **Song-Based Recommendations:** Create playlists based on recommended tracks using seeds, artists, and genres.
- **Dynamic Playlist Creation:** Automatically create playlists with customized names, descriptions, and public/private visibility settings.

## **Technologies Used**

- **Node.js:** Backend development and API integration.
- **Spotify Web API:** Fetching data such as related artists, top tracks, and recommendations.
- **Postman:** Testing and debugging API requests during development.

## **API Endpoints**

### **Authentication**
- **GET `/login`**  
    Redirects the user to Spotify's login page for authentication.

- **GET `/callback`**  
    Handles the callback after successful login and sets access tokens.

- **GET `/me`**  
    Fetches the authenticated user's profile information.

### **Features**

- **POST `/discover/related-artists`**  
    Generates a playlist based on related artists and their top tracks.

    **Example Request Body:**  
    ```json
    {
      "artist": "Bolden",
      "playlistName": "Bolden Type Beat",
      "description": "Playlist of songs from related artists to Bolden",
      "publicStatus": true
    }
    ```

    **Example Result:**  
    [Bolden Type Beat Playlist](https://open.spotify.com/playlist/45qeLf3DpiUe4rBmi4OpTE?utm_source=generator)

    **Note:** This feature is not functional due to API limitations.

- **POST `/discover/recommended-tracks`**  
    Generates a playlist based on song recommendations using seeds.

    **Example Request Body:**  
    ```json
    {
      "artist1": "Kanye West",
      "artist2": "Drake",
      "track1": "Ghost Town",
      "track2": "Furthest Thing",
      "genres": ["hip-hop", "rap"],
      "playlistName": "Vibes",
      "description": "Playlist of recommended tracks",
      "publicStatus": true
    }
    ```

    **Note:** This feature is not functional due to API limitations.

## **Resources**

- [Spotify Web API Documentation](https://developer.spotify.com/documentation/web-api/)
- [Spotify Web API Node](https://github.com/thelinmichael/spotify-web-api-node)
