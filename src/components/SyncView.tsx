import {
  dumpUserData,
  importUserDataDump,
  validateUserDataDump,
} from "../data/CardDataProvider";
import {
  isNativeBridgeAvailable,
  shareDataAsFile,
} from "../db/SwiftQueryProvider";
import { Component } from "react";

class SyncViewProps {}

class SyncViewState {}

export default class SyncView extends Component<SyncViewProps, SyncViewState> {
  constructor(props: SyncViewProps) {
    super(props);
    this.state = new SyncViewState();
  }

  setResults(results: any) {
    const newState = { ...this.state, results: results, error: undefined };
    this.setState(newState);
  }

  async exportDatabase() {
    try {
      const resultDump = await dumpUserData();
      if (isNativeBridgeAvailable()) {
        // WKWebView cannot trigger programmatic anchor downloads; the
        // native side writes the file and presents the share sheet.
        await shareDataAsFile("hanja-reviews.json", JSON.stringify(resultDump));
        return;
      }
      const blob = new Blob([JSON.stringify(resultDump)], {
        type: "application/octet-stream",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", "hanja-reviews.json");
      document.body.appendChild(link);
      link.click();
    } catch (err) {}
  }
  async importDatabase() {
    const fileElement = document.getElementById("fileItem") as HTMLInputElement;
    if (!fileElement) {
      return;
    }
    if (!fileElement.files) {
      return;
    }
    if (fileElement.files.length == 0) {
      alert("No file added, can't import");
      return;
    }
    const file = fileElement.files[0];
    let reader = new FileReader();

    reader.onload = async function (_) {
      if (reader.result) {
        const buffer = reader.result as ArrayBuffer;
        const decoder = new TextDecoder("utf-8");
        const decoded = decoder.decode(buffer);
        const parsed = JSON.parse(decoded);
        const castResult = validateUserDataDump(parsed);
        const res = await importUserDataDump(castResult);
        console.log(`Import input: ${res}`);
      }
    };
    reader.readAsArrayBuffer(file);
  }

  render() {
    return (
      <div>
        <h2>Sync</h2>
        <button onClick={this.exportDatabase.bind(this)}>Export</button>
        <button onClick={this.importDatabase.bind(this)}>Import</button>
        <input id="fileItem" type="file"></input>
      </div>
    );
  }
}
