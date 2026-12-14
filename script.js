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

const GRID_CACHE_KEY = "atmos_temperature_grid_v3";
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
async function generateTemperatureImage(grid) {
    await mapReady;

    const width = 720;
    const height = 340;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(width, height);

    for (let y = 0; y < height; y++) {
        const mercatorY = 1 - (2 * y) / (height - 1);

        const lat = Math.atan(
            Math.sinh(Math.PI * mercatorY)
        ) * (180 / Math.PI);

        const latPosition = Math.max(
            0,
            Math.min(LAT_COUNT - 1, (lat - MIN_LAT) / LAT_STEP)
        );

        const latLow = Math.floor(latPosition);
        const latHigh = Math.min(LAT_COUNT - 1, latLow + 1);
        const latFraction = latPosition - latLow;

        for (let x = 0; x < width; x++) {
            const lon = -180 + (x / (width - 1)) * 360;

            const lonPosition = (lon + 180) / LON_STEP;

            const lonLow = Math.floor(lonPosition) % LON_COUNT;
            const lonHigh = (lonLow + 1) % LON_COUNT;
            const lonFraction = lonPosition - Math.floor(lonPosition);

            const samples = [
                {
                    value: grid[latLow][lonLow],
                    weight: (1 - latFraction) * (1 - lonFraction)
                },
                {
                    value: grid[latLow][lonHigh],
                    weight: (1 - latFraction) * lonFraction
                },
                {
                    value: grid[latHigh][lonLow],
                    weight: latFraction * (1 - lonFraction)
                },
                {
                    value: grid[latHigh][lonHigh],
                    weight: latFraction * lonFraction
                }
            ];

            let total = 0;
            let weightTotal = 0;

            for (const sample of samples) {
                if (sample.value !== null) {
                    total += sample.value * sample.weight;
                    weightTotal += sample.weight;
                }
            }

            const temperature = weightTotal > 0
                ? total / weightTotal
                : 0;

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

    if (map.getSource("temperature-image-source")) {
        map.removeLayer("temperature-image");
        map.removeSource("temperature-image-source");
    }

    map.addSource("temperature-image-source", {
        type: "image",
        url: imageUrl,
        coordinates: [
            [-180, 85.051129],
            [180, 85.051129],
            [180, -85.051129],
            [-180, -85.051129]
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

    console.log("Temperature image generated.");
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
    console.log("Fetching fresh global temperatures...");

    const locations = [];

    for (let lat = MIN_LAT; lat <= MAX_LAT; lat += LAT_STEP) {
        for (let lon = -180; lon < 180; lon += LON_STEP) {
            locations.push({ lat, lon });
        }
    }

    const grid = Array.from(
        { length: LAT_COUNT },
        () => new Array(LON_COUNT).fill(null)
    );

    const batchSize = 50;

    for (let i = 0; i < locations.length; i += batchSize) {
        const batch = locations.slice(i, i + batchSize);

        const lats = batch.map(p => p.lat).join(",");
        const lons = batch.map(p => p.lon).join(",");

        const url =
            `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m`;

        const response = await fetchWeather(url);

        const result = await response.json();
        const data = Array.isArray(result) ? result : [result];

        data.forEach((weather, index) => {
            const temp = weather.current?.temperature_2m;

            if (temp == null || !batch[index]) return;

            const latIndex = Math.round(
                (batch[index].lat - MIN_LAT) / LAT_STEP
            );

            const lonIndex = Math.round(
                (batch[index].lon + 180) / LON_STEP
            ) % LON_COUNT;

            grid[latIndex][lonIndex] = temp;
        });
    }

    let validReadings = 0;

    grid.forEach(row => {
        row.forEach(temp => {
            if (temp !== null) validReadings++;
        });
    });

    if (validReadings === 0) {
        throw new Error("No temperature readings received.");
    }

    console.log(`${validReadings} readings received.`);

    // Save the grid for 30 minutes.
    try {
        localStorage.setItem(
            GRID_CACHE_KEY,
            JSON.stringify({
                timestamp: Date.now(),
                grid: grid
            })
        );
    } catch (error) {
        console.warn("Could not save temperature cache:", error);
    }

    return grid;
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
