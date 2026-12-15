
from flask import Flask, jsonify
import xarray as xr
import os

app = Flask(__name__)

DATA_FILE = os.path.join(
    os.path.dirname(__file__),
    "noaa_test.grib2"
)


@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    return response


@app.route("/api/status")
def status():
    return jsonify({
        "status": "online",
        "source": "NOAA GFS"
    })


@app.route("/api/temperature")
def temperature():
    try:
        ds = xr.open_dataset(
            DATA_FILE,
            engine="cfgrib",
            backend_kwargs={"indexpath": ""}
        )

        temp = ds["t2m"] - 273.15

        data = {
            "source": "NOAA GFS",
            "unit": "C",
            "latitude": ds.latitude.values.tolist(),
            "longitude": ds.longitude.values.tolist(),
            "temperature": temp.values.tolist()
        }

        ds.close()

        return jsonify(data)

    except Exception as error:
        return jsonify({"error": str(error)}), 500


if __name__ == "__main__":
    app.run(debug=True, port=5000)
