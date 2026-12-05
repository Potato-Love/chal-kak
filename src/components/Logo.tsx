import Image from "next/image";

export function Logo() {
  return (
    <Image
      src="/logo.png"
      alt="Chal-kak 로고"
      width={150}
      height={50}
      className="-ml-4 h-8 w-auto object-contain"
    />
  );
}
