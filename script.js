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
let noaaTemperatureGrid = null;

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

    noaaTemperatureGrid = data;

    const latitudes = data.latitude;
    const longitudes = data.longitude;
    const temperatures = data.temperature;

    const width = longitudes.length;
    const height = latitudes.length;

    // Web Mercator latitude limits.
    const MAX_LAT = 85.05112878;

    // Convert latitude to Mercator Y.
    function latitudeToMercatorY(latitude) {
        const lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, latitude));
        const radians = lat * Math.PI / 180;

        return (
            1 - Math.log(
                Math.tan(radians) + 1 / Math.cos(radians)
            ) / Math.PI
        ) / 2;
    }

    // Convert Mercator Y back to latitude.
    function mercatorYToLatitude(y) {
        return Math.atan(
            Math.sinh(Math.PI * (1 - 2 * y))
        ) * 180 / Math.PI;
    }

    // Create a destination canvas in Mercator projection.
    const outputWidth = width;
    const outputHeight = height;

    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputHeight;

    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(outputWidth, outputHeight);

    for (let y = 0; y < outputHeight; y++) {
        const mercatorY = y / (outputHeight - 1);

        const latitude = mercatorYToLatitude(mercatorY);

        // Find surrounding latitude rows.
        let latIndex = 0;

        while (
            latIndex < height - 2 &&
            latitudes[latIndex + 1] > latitude
        ) {
            latIndex++;
        }

        const latFraction = Math.max(0, Math.min(1,
            (latitudes[latIndex] - latitude) /
            (latitudes[latIndex] - latitudes[latIndex + 1])
        ));

        for (let x = 0; x < outputWidth; x++) {
            const longitude = longitudes[0] +
                (x / (outputWidth - 1)) *
                (longitudes[width - 1] - longitudes[0]);

            const lonIndex = Math.min(
                width - 2,
                Math.floor(
                    (longitude - longitudes[0]) /
                    (longitudes[1] - longitudes[0])
                )
            );

            const lonFraction =
                (longitude - longitudes[lonIndex]) /
                (longitudes[lonIndex + 1] - longitudes[lonIndex]);

            // NOAA latitude is north to south.
            const topLeft = temperatures[latIndex][lonIndex];
            const topRight = temperatures[latIndex][lonIndex + 1];

            const bottomLeft = temperatures[latIndex + 1][lonIndex];
            const bottomRight = temperatures[latIndex + 1][lonIndex + 1];

            const top = topLeft +
                (topRight - topLeft) * lonFraction;

            const bottom = bottomLeft +
                (bottomRight - bottomLeft) * lonFraction;

            const temperature = top +
                (bottom - top) * latFraction;

            const colour = getColour(temperature);

            const index = (y * outputWidth + x) * 4;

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
            [longitudes[0] - 0.125, MAX_LAT],
            [longitudes[width - 1] + 0.125, MAX_LAT],
            [longitudes[width - 1] + 0.125, -MAX_LAT],
            [longitudes[0] - 0.125, -MAX_LAT]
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

    console.log("Mercator-projected NOAA temperature image generated.");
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

// Get temperature at a clicked location using the NOAA grid.
async function getLocationTemperature(latitude, longitude) {
    if (!noaaTemperatureGrid) {
        throw new Error("NOAA temperature data has not loaded yet.");
    }

    const latitudes = noaaTemperatureGrid.latitude;
    const longitudes = noaaTemperatureGrid.longitude;
    const temperatures = noaaTemperatureGrid.temperature;

    // Match longitude to the NOAA grid.
    const gridCentre =
        (longitudes[0] + longitudes[longitudes.length - 1]) / 2;

    longitude += 360 * Math.round((gridCentre - longitude) / 360);

    // Check NOAA coverage.
    if (
        latitude < latitudes[0] ||
        latitude > latitudes[latitudes.length - 1] ||
        longitude < longitudes[0] ||
        longitude > longitudes[longitudes.length - 1]
    ) {
        throw new Error("Outside current NOAA data coverage.");
    }

    // Find surrounding grid cells.
    function findIndex(values, target) {
        for (let i = 0; i < values.length - 1; i++) {
            if (target >= values[i] && target <= values[i + 1]) {
                return i;
            }
        }

        return values.length - 2;
    }

    const latIndex = findIndex(latitudes, latitude);
    const lonIndex = findIndex(longitudes, longitude);

    const latFraction =
        (latitude - latitudes[latIndex]) /
        (latitudes[latIndex + 1] - latitudes[latIndex]);

    const lonFraction =
        (longitude - longitudes[lonIndex]) /
        (longitudes[lonIndex + 1] - longitudes[lonIndex]);

    // Get surrounding temperatures.
    const bottomLeft = temperatures[latIndex][lonIndex];
    const bottomRight = temperatures[latIndex][lonIndex + 1];
    const topLeft = temperatures[latIndex + 1][lonIndex];
    const topRight = temperatures[latIndex + 1][lonIndex + 1];

    // Interpolate temperature.
    const bottom =
        bottomLeft + (bottomRight - bottomLeft) * lonFraction;

    const top =
        topLeft + (topRight - topLeft) * lonFraction;

    return bottom + (top - bottom) * latFraction;
}


// Click anywhere on the map to inspect NOAA temperature.
map.on("click", async (event) => {
    const latitude = event.lngLat.lat;
    const longitude = event.lngLat.lng;

    const popup = new maplibregl.Popup()
        .setLngLat([longitude, latitude])
        .setHTML("<strong>Loading NOAA temperature...</strong>")
        .addTo(map);

    try {
        const loaded = await loadTemperature();

        if (!loaded) {
            throw new Error("Unable to load NOAA data.");
        }

        const temperature = await getLocationTemperature(
            latitude,
            longitude
        );

        popup.setHTML(`
            <div style="font-family: Arial; color: #222;">
                <strong>NOAA GFS Temperature</strong>
                <h2>${temperature.toFixed(1)}°C</h2>
                <small>
                    ${latitude.toFixed(2)}°,
                    ${longitude.toFixed(2)}°
                </small>
            </div>
        `);

    } catch (error) {
        console.error("NOAA location temperature error:", error);

        popup.setHTML(`
            <strong>${error.message}</strong>
        `);
    }
});