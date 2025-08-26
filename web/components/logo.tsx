import Image from "next/image";

export function Logo() {
  return (
    <Image
      src="/assets/vega-logo.svg"
      height={35}
      width={35}
      alt="Vega by Axion logo - AI developers' LLM observability and monitoring platform"
    />
  );
}
