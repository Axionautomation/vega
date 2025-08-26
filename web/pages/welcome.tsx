import { useOrg } from "@/components/layout/org/organizationContext";
import { useRouter } from "next/router";
import { useEffect } from "react";
import Image from "next/image";

const Welcome = () => {
  const org = useOrg();
  const router = useRouter();

  useEffect(() => {
    router.push("/onboarding");
  }, [org, router]);
  
  return (
    <div className="flex h-screen flex-col items-center justify-center">
      <div className="flex flex-col items-center space-y-4">
        <Image
          src="/static/vega-icon.svg"
          alt="Vega Icon"
          width={80}
          height={80}
          className="animate-pulse"
        />
        <p className="text-lg font-medium text-gray-900 dark:text-gray-100">
          Just setting up your account...
        </p>
      </div>
    </div>
  );
};

export default Welcome;
