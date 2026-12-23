// A picture as a file: named by when it was taken, and saved to the device.

/** `picture` as a file named by when it was taken. */
export function pictureFile(picture: Blob, at = new Date()): File {
	const two = (value: number) => String(value).padStart(2, "0");
	const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join("-");
	const time = [two(at.getHours()), two(at.getMinutes()), two(at.getSeconds())].join("");
	return new File([picture], `pi-screenshot-${day}-${time}.png`, { type: "image/png" });
}

/** Saves `file` as the browser saves a download. */
export function save(file: File): void {
	const url = URL.createObjectURL(file);
	const link = document.createElement("a");
	link.href = url;
	link.download = file.name;
	link.click();
	// The browser reads it after the click returned.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
