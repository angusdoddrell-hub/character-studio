// Library LoRAs made for H3 Image are named "[H3 Image] ...". The swap adapter itself is always applied automatically.
export function isH3ImageLora(name = "") {
  return /^\[H3 Image\]/i.test(name) && !/character swap/i.test(name);
}
