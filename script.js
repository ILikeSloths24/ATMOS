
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
