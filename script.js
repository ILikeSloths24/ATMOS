const API_KEY = "cb1_5ps8_1_8edb3696636ff47035eebaa5";

const map = new maplibregl.Map({
    container: "map",
    style: {
        version: 8,
        sources: {
            carto: {
                type: "raster",
                tiles: [
                    `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${API_KEY}`
                ],
                tileSize: 256,
                attribution: "© OpenStreetMap contributors © CARTO"
            }
        },
        layers: [
            {
                id: "dark-map",
                type: "raster",
                source: "carto"
            }
        ]
    },
    center: [0, 20],
    zoom: 1.5,
    minZoom: 1,
    maxZoom: 10
});

map.addControl(new maplibregl.NavigationControl(), "top-right");

const mapReady = new Promise(resolve => {
    map.once("load", resolve);
});

let temperatureLoaded = false;
let temperatureLoadPromise = null;

const GRID_CACHE_KEY = "atmos_temperature_grid_v4";
const GRID_CACHE_DURATION = 30 * 60 * 1000;

const locationCache = new Map();
const locationRequests = new Map();
const LOCATION_CACHE_DURATION = 15 * 60 * 1000;

const MIN_LAT = -78.75;
const MAX_LAT = 78.75;
const LAT_STEP = 22.5;
const LON_STEP = 30;

const LAT_COUNT = 8;
const LON_COUNT = 12;

// Temperature colours
function getColour(temp) {
    const stops = [
        [-20, [25, 55, 255]],
        [0, [0, 180, 255]],
        [10, [40, 210, 130]],
        [20, [255, 225, 60]],
        [30, [255, 125, 30]],
        [40, [230, 35, 35]]
    ];

    for (let i = 0; i < stops.length - 1; i++) {
        const [t1, c1] = stops[i];
        const [t2, c2] = stops[i + 1];

        if (temp <= t2) {
            const f = Math.max(0, (temp - t1) / (t2 - t1));

            return c1.map((value, j) =>
                Math.round(value + (c2[j] - value) * f)
            );
        }
    }

    return [230, 35, 35];
}

// Generate the temperature image from a grid.

async function generateTemperatureImage(data) {
    await mapReady;

    const latitudes = data.latitude;
    const longitudes = data.longitude;
    const temperatures = data.temperature;

    const width = longitudes.length;
    const height = latitudes.length;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(width, height);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {

            // NOAA latitude runs from south to north.
            // Flip the rows so the image runs north to south.
            const temperature = temperatures[height - 1 - y][x];

            const colour = getColour(temperature);
            const index = (y * width + x) * 4;

            image.data[index] = colour[0];
            image.data[index + 1] = colour[1];
            image.data[index + 2] = colour[2];
            image.data[index + 3] = 255;
        }
    }

    ctx.putImageData(image, 0, 0);

    const imageUrl = canvas.toDataURL("image/png");

    if (map.getLayer("temperature-image")) {
        map.removeLayer("temperature-image");
    }

    if (map.getSource("temperature-image-source")) {
        map.removeSource("temperature-image-source");
    }

    map.addSource("temperature-image-source", {
        type: "image",
        url: imageUrl,
        coordinates: [
    [longitudes[0] - 0.125, latitudes[height - 1] + 1.5],
    [longitudes[width - 1] + 0.125, latitudes[height - 1] + 1.5],
    [longitudes[width - 1] + 0.125, latitudes[0] + 1.5],
    [longitudes[0] - 0.125, latitudes[0] + 1.5]
]

    });

    map.addLayer({
        id: "temperature-image",
        type: "raster",
        source: "temperature-image-source",
        paint: {
            "raster-opacity": 0.4,
            "raster-resampling": "linear"
        }
    });

    temperatureLoaded = true;

    console.log("NOAA temperature image generated.");
}

let apiCooldownUntil = 0;

async function fetchWeather(url) {
    if (Date.now() < apiCooldownUntil) {
        throw new Error("Weather API is cooling down. Try again later.");
    }

    const response = await fetch(url);

    if (response.status === 429) {
        apiCooldownUntil = Date.now() + 120000;
        throw new Error("Rate limit reached. Cooling down for 2 minutes.");
    }

    if (!response.ok) {
        throw new Error(`Weather API error: ${response.status}`);
    }

    return response;
}
// Fetch a fresh global temperature grid.

async function fetchTemperatureGrid() {
    console.log("Fetching NOAA GFS temperatures...");

    const response = await fetch(
        "http://127.0.0.1:5000/api/temperature"
    );

    if (!response.ok) {
        throw new Error(`NOAA backend error: ${response.status}`);
    }

    const data = await response.json();

    if (data.error) {
        throw new Error(data.error);
    }

    console.log("NOAA temperature data received.");
    console.log("Grid dimensions:", data.temperature.length, "x", data.temperature[0].length);

    return {
        latitude: data.latitude,
        longitude: data.longitude,
        temperature: data.temperature
    };
}

// Load temperatures, using the cache when possible.
function loadTemperature() {
    if (temperatureLoaded) {
        return Promise.resolve(true);
    }

    if (temperatureLoadPromise) {
        return temperatureLoadPromise;
    }

    temperatureLoadPromise = loadTemperatureData()
        .finally(() => {
            temperatureLoadPromise = null;
        });

    return temperatureLoadPromise;
}

async function loadTemperatureData() {
    await mapReady;

    try {
        // Check for a cached grid.
        try {
            const cachedGrid = localStorage.getItem(GRID_CACHE_KEY);

            if (cachedGrid) {
                const cache = JSON.parse(cachedGrid);

                const cacheIsValid =
                    Date.now() - cache.timestamp < GRID_CACHE_DURATION;

                if (cacheIsValid && cache.grid) {
                    console.log("Using cached temperature grid.");

                    await generateTemperatureImage(cache.grid);
                    return true;
                }
            }
        } catch (error) {
            console.warn("Invalid temperature cache:", error);
        }

        // No valid cache: fetch fresh data.
        const grid = await fetchTemperatureGrid();

        await generateTemperatureImage(grid);

        console.log("Temperature map loaded successfully.");

        return true;

    } catch (error) {
        console.error("Temperature loading failed:", error);
        return false;
    }
}

map.on("load", () => {
    console.log("ATMOS ready.");
});

// Layer switching
document.querySelectorAll(".layer-button").forEach(button => {
    button.addEventListener("click", async () => {
        document.querySelectorAll(".layer-button").forEach(btn => {
            btn.classList.remove("active");
        });

        button.classList.add("active");

        if (button.dataset.layer === "temperature") {
            const success = await loadTemperature();

            // Only show it if temperature is still the selected layer.
            if (success && button.classList.contains("active")) {
                map.setLayoutProperty(
                    "temperature-image",
                    "visibility",
                    "visible"
                );

                map.setLayoutProperty(
                    "dark-map",
                    "visibility",
                    "visible"
                );

                map.setPaintProperty(
                    "dark-map",
                    "raster-opacity",
                    0.90
                );
            }
        } else {
            map.setLayoutProperty(
                "dark-map",
                "visibility",
                "visible"
            );

            map.setPaintProperty(
                "dark-map",
                "raster-opacity",
                1
            );

            if (temperatureLoaded) {
                map.setLayoutProperty(
                    "temperature-image",
                    "visibility",
                    "none"
                );
            }
        }
    });
});

// Get temperature for a clicked location, using a cache.
async function getLocationTemperature(latitude, longitude) {
    const cacheKey =
        `${latitude.toFixed(2)},${longitude.toFixed(2)}`;

    // Check the location cache.
    const cached = locationCache.get(cacheKey);

    if (
        cached &&
        Date.now() - cached.timestamp < LOCATION_CACHE_DURATION
    ) {
        console.log("Using cached location temperature.");
        return cached.temperature;
    }

    // Avoid duplicate requests for the same location.
    if (locationRequests.has(cacheKey)) {
        return locationRequests.get(cacheKey);
    }

    const request = (async () => {
        const url =
            `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m`;

        const response = await fetchWeather(url);

        const data = await response.json();
        const temperature = data.current?.temperature_2m;

        if (temperature == null) {
            throw new Error("No temperature available.");
        }

        locationCache.set(cacheKey, {
            temperature: temperature,
            timestamp: Date.now()
        });

        return temperature;
    })();

    locationRequests.set(cacheKey, request);

    try {
        return await request;
    } finally {
        locationRequests.delete(cacheKey);
    }
}

// Click anywhere on the map to inspect the temperature.
map.on("click", async (event) => {
    const latitude = event.lngLat.lat;
    const longitude = event.lngLat.lng;

    const popup = new maplibregl.Popup()
        .setLngLat([longitude, latitude])
        .setHTML("<strong>Loading temperature...</strong>")
        .addTo(map);

    try {
        const temperature = await getLocationTemperature(
            latitude,
            longitude
        );

        popup.setHTML(`
            <div style="font-family: Arial; color: #222;">
                <strong>Temperature</strong>
                <h2>${temperature}°C</h2>
                <small>
                    ${latitude.toFixed(2)}°,
                    ${longitude.toFixed(2)}°
                </small>
            </div>
        `);

    } catch (error) {
        console.error("Location temperature error:", error);

        popup.setHTML(
            "<strong>Unable to load temperature. Try again shortly.</strong>"
        );
    }
});
