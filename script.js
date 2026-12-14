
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

let temperatureLoaded = false;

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

async function loadTemperature() {
    if (temperatureLoaded) {
        map.setLayoutProperty("dark-map", "visibility", "none");
        map.setLayoutProperty("temperature-image", "visibility", "visible");
        return;
    }

    console.log("Fetching global temperature data...");

    const locations = [];

    for (let lat = -80; lat <= 80; lat += 10) {
        for (let lon = -180; lon < 180; lon += 10) {
            locations.push({ lat, lon });
        }
    }

    const readings = [];
    const batchSize = 50;

    for (let i = 0; i < locations.length; i += batchSize) {
        const batch = locations.slice(i, i + batchSize);

        const lats = batch.map(p => p.lat).join(",");
        const lons = batch.map(p => p.lon).join(",");

        const url =
            `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m`;

        try {
            const response = await fetch(url);

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const data = await response.json();

            data.forEach((weather, index) => {
                const temp = weather.current?.temperature_2m;

                if (temp == null) return;

                readings.push({
                    lat: batch[index].lat,
                    lon: batch[index].lon,
                    temp
                });
            });

        } catch (error) {
            console.error("Weather request failed:", error);
        }
    }

    if (readings.length === 0) {
        console.error("No temperature readings received.");
        return;
    }

    console.log(`${readings.length} readings received.`);

    // Generate thermal image
    const width = 720;
    const height = 360;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(width, height);

    // Interpolate between nearby weather readings
    for (let y = 0; y < height; y++) {
        const lat = 80 - (y / height) * 160;

        for (let x = 0; x < width; x++) {
            const lon = (x / width) * 360 - 180;

            let weightedTemp = 0;
            let totalWeight = 0;

            for (const point of readings) {
                let lonDiff = Math.abs(lon - point.lon);
                lonDiff = Math.min(lonDiff, 360 - lonDiff);

                const latDiff = lat - point.lat;

                const distance =
                    (lonDiff * lonDiff) +
                    (latDiff * latDiff);

                const weight = 1 / Math.pow(distance + 20, 2);

                weightedTemp += point.temp * weight;
                totalWeight += weight;
            }

            const temperature = weightedTemp / totalWeight;
            const colour = getColour(temperature);

            const index = (y * width + x) * 4;

            image.data[index] = colour[0];
            image.data[index + 1] = colour[1];
            image.data[index + 2] = colour[2];
            image.data[index + 3] = 190;
        }
    }

    ctx.putImageData(image, 0, 0);

    const imageUrl = canvas.toDataURL("image/png");

    map.addSource("temperature-image-source", {
        type: "image",
        url: imageUrl,
        coordinates: [
            [-180, 80],
            [180, 80],
            [180, -80],
            [-180, -80]
]
    });

    map.addLayer({
        id: "temperature-image",
        type: "raster",
        source: "temperature-image-source",
        paint: {
            "raster-opacity": 0.8,
            "raster-resampling": "linear"
        }
    });

    temperatureLoaded = true;

    map.setPaintProperty("dark-map", "raster-opacity", 0.75);

    console.log("Thermal map generated.");
}

map.on("load", () => {
    console.log("ATMOS ready.");
});


document.querySelectorAll(".layer-button").forEach(button => {
    button.addEventListener("click", async () => {
        document.querySelectorAll(".layer-button").forEach(btn => {
            btn.classList.remove("active");
        });

        button.classList.add("active");

        if (button.dataset.layer === "temperature") {
            try {
                await loadTemperature();

                if (temperatureLoaded) {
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
                        0.25
                    );
                }
            } catch (error) {
                console.error("Temperature layer error:", error);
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


map.on("click", async (event) => {
    const latitude = event.lngLat.lat;
    const longitude = event.lngLat.lng;

    try {
        const url =
            `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m`;

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        const temperature = data.current.temperature_2m;

        new maplibregl.Popup()
            .setLngLat([longitude, latitude])
            .setHTML(`
                <div style="font-family: Arial; color: #222;">
                    <strong>Temperature</strong>
                    <h2>${temperature}°C</h2>
                    <small>${latitude.toFixed(2)}°, ${longitude.toFixed(2)}°</small>
                </div>
            `)
            .addTo(map);

    } catch (error) {
        console.error("Location temperature error:", error);
    }
});
