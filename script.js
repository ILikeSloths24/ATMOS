
const map = new maplibregl.Map({
    container: "map",

    style: {
        version: 8,

        sources: {
            carto: {
                type: "raster",
                tiles: [
                    "https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=cb1_5ps8_1_8edb3696636ff47035eebaa5"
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

map.addControl(
    new maplibregl.NavigationControl(),
    "top-right"
);

map.on("load", () => {
    console.log("ATMOS map loaded successfully.");
});

// GET TEMPERATURE WHEN THE MAP IS CLICKED

map.on("click", async (event) => {
    const latitude = event.lngLat.lat;
    const longitude = event.lngLat.lng;

    const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m`;

    try {
        const response = await fetch(url);
        const data = await response.json();

        const temperature = data.current.temperature_2m;

        new maplibregl.Popup()
            .setLngLat(event.lngLat)
            .setHTML(`
                <strong>ATMOS WEATHER</strong>
                <p>Temperature: ${temperature}°C</p>
                <small>${latitude.toFixed(2)}°, ${longitude.toFixed(2)}°</small>
            `)
            .addTo(map);

    } catch (error) {
        console.error("Weather data error:", error);
    }
});
