import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';

@Injectable({
  providedIn: 'root'
})
export class EcowittApiService {

  ACCESS_KEY: string = "";

  constructor(
    private http: HttpClient
  ) { }

  executeEcowittApiCall(url: string, parameters?: any) {
    let params = new HttpParams();
    if (parameters) {
      Object.keys(parameters).forEach(key => {
        params = params.set(key, parameters[key]);
      });
    }
    const headers = new HttpHeaders({
      'Accept': 'application/json',
      'X-Weather-Key': this.ACCESS_KEY,
    });
    return this.http.get(url, {
      headers,
      params
    });
  }

  getEcowittApi() {
    return 'api/ecowitt.php';
  }

  getDevices() {
    return `${this.getEcowittApi()}?endpoint=list`;
  }

  getDeviceDetail(mac: string) {
    return `${this.getEcowittApi()}?endpoint=info&mac=${encodeURIComponent(mac)}`;
  }

  getHistory(data: { mac: string, start_date: string; end_date: string; devices: string }) {
    console.log("fetching history data", data);
    const qs = new URLSearchParams({
      endpoint: 'history',
      mac: data.mac,
      start_date: data.start_date,
      end_date: data.end_date,
      cycle_type: '5min',
      call_back: data.devices,
      temp_unitid: '1',
      rainfall_unitid: '12',
    }).toString();
    return `${this.getEcowittApi()}?${qs}`;
  }

  getRealtime(data: { mac: string, devices: string }) {
    console.log("fetching realtime data", data);
    const qs = new URLSearchParams({
      endpoint: 'real_time',
      mac: data.mac,
      call_back: data.devices,
      temp_unitid: '1',
      rainfall_unitid: '12',
    }).toString();
    return `${this.getEcowittApi()}?${qs}`;
  }

}
