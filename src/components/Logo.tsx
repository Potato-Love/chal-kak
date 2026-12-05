import Image from "next/image";

export function Logo() {
  return (
    <Image
      data-logo
      src="/logo.png"
      alt="Chalkak 로고"
      width={830}
      height={192}
      className="-ml-2 h-[30px] w-auto translate-y-1 object-contain"
      priority
    />
  );
}
