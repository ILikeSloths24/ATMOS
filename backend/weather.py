
from flask import Flask, jsonify
import xarray as xr
import os
import urllib.request
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

app = Flask(__name__)

DATA_FILE = os.path.join(
    os.path.dirname(__file__),
    "noaa_global.grib2"
)

NOAA_URL = "https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl"


@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    return response



def download_global_temperature():
    url = (
        "https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl"
        "?file=gfs.t12z.pgrb2.0p25.f000"
        "&var_TMP=on"
        "&lev_2_m_above_ground=on"
        "&dir=%2Fgfs.20261215%2F12%2Fatmos"
    )

    temporary_file = DATA_FILE + ".tmp"

    try:
        print("Downloading global NOAA GFS temperature data...")

        request = urllib.request.Request(
            url,
            headers={"User-Agent": "ATMOS Weather Dashboard"}
        )

        with urllib.request.urlopen(request, timeout=180) as response:
            with open(temporary_file, "wb") as output:
                output.write(response.read())

        ds = xr.open_dataset(
            temporary_file,
            engine="cfgrib",
            backend_kwargs={"indexpath": ""}
        )

        if ds["t2m"].size < 100000:
            ds.close()
            raise ValueError("Incomplete global temperature grid.")

        print("Grid dimensions:", ds["t2m"].shape)

        ds.close()
        os.replace(temporary_file, DATA_FILE)

        print("Global NOAA data downloaded successfully.")
        return True

    except Exception as error:
        print("NOAA download failed:", error)

        if os.path.exists(temporary_file):
            os.remove(temporary_file)

        raise

@app.route("/api/status")
def status():
    return jsonify({
        "status": "online",
        "source": "NOAA GFS"
    })


@app.route("/api/temperature")
def temperature():
    try:
        if not os.path.exists(DATA_FILE):
            download_global_temperature()

        ds = xr.open_dataset(
            DATA_FILE,
            engine="cfgrib",
            backend_kwargs={"indexpath": ""}
        )

        temp = (ds["t2m"] - 273.15).sortby("latitude")

        data = {
            "source": "NOAA GFS",
            "unit": "C",
            "latitude": temp.latitude.values.tolist(),
            "longitude": temp.longitude.values.tolist(),
            "temperature": temp.values.tolist()
        }

        ds.close()

        return jsonify(data)

    except Exception as error:
        print("Temperature error:", error)
        return jsonify({"error": str(error)}), 500


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
