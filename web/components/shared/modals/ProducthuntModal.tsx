import ThemedModal from "../themed/themedModal";
import { XMarkIcon } from "@heroicons/react/24/solid";
import { useState, useEffect } from "react";
import { ArrowUpRightIcon } from "@heroicons/react/24/outline";
import Cookies from "js-cookie";

interface ProducthuntModalProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  upgradeOpen: (open: boolean) => void;
}

const ProducthuntSupportModal: React.FC<ProducthuntModalProps> = ({
  open,
  setOpen,
}) => {

  return (
    <ThemedModal open={open} setOpen={setOpen}>
      <div className="flex w-[374px] flex-col items-start space-y-6 text-left">
        <div className="flex w-full items-center justify-between">
          <div className="text-2xl font-bold text-gray-900 dark:text-white">
            Welcome to Vega! 🚀
          </div>
          <XMarkIcon
            className="h-6 w-6 cursor-pointer text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            onClick={() => setOpen(false)}
          />
        </div>

        <p className="text-gray-600 dark:text-gray-300">
          Welcome to Vega by Axion! We're excited to have you here.
        </p>

        <p className="text-gray-600 dark:text-gray-300">
          Get started with our AI observability platform and monitor your LLM applications with ease.
        </p>
      </div>
    </ThemedModal>
  );
};

const UpgradeOfferModal: React.FC<ProducthuntModalProps> = ({
  open,
  setOpen,
  upgradeOpen,
}) => {
  const handleUpgradeClick = () => {
    // Implement your upgrade logic here
    Cookies.set("closedProductHuntPromo", "true", { expires: 365 });
    setOpen(false);
    upgradeOpen(true);
  };

  return (
    <ThemedModal open={open} setOpen={setOpen}>
      <div className="flex w-[374px] flex-col items-start space-y-6 text-left">
        <div className="flex w-full items-center justify-between">
          <div className="text-2xl font-bold text-gray-900 dark:text-white">
            Welcome to Vega! 🚀
          </div>
          <XMarkIcon
            className="h-6 w-6 cursor-pointer text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            onClick={() => setOpen(false)}
          />
        </div>

        <p className="text-gray-600 dark:text-gray-300">
          Welcome to Vega by Axion! We're excited to have you on board.
        </p>

        <p className="text-sm italic text-gray-500 dark:text-gray-400">
          Your AI observability platform is ready to help you build better AI applications.
        </p>

        <button
          onClick={handleUpgradeClick}
          tabIndex={-1}
          className="rounded-md bg-sky-500 px-6 py-3 text-white transition-colors hover:bg-sky-600"
        >
          Get Started
        </button>
      </div>
    </ThemedModal>
  );
};

export const ProducthuntLaunchCard: React.FC = () => {
  return (
    <div>
      <h2 className="mb-4 text-sm font-medium">Welcome to Vega! 🚀</h2>
      <p className="mb-4 text-xs text-gray-600">
        Your AI observability platform is ready to go! 🎉
      </p>
    </div>
  );
};

export const ProducthuntLaunchPromoCard: React.FC<{
  setOpen: (_open: boolean) => void;
}> = ({ setOpen }) => {
  return (
    <div>
      <div className="flex w-full items-center justify-between">
        <h2 className="mb-4 text-sm font-medium">Welcome to Vega! 🚀</h2>
        <ArrowUpRightIcon
          className="mb-4 h-4 w-4 cursor-pointer text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
          onClick={() => setOpen(true)}
        />
      </div>

      <p className="mb-4 text-xs text-gray-600">
        Your AI observability platform is ready to help you build better AI applications.
      </p>
    </div>
  );
};

const ProducthuntModal: React.FC<{
  setUpgradeOpen: (_open: boolean) => void;
}> = ({ setUpgradeOpen }) => {
  const [open, setOpen] = useState(false);
  const [visitedProductHunt, setVisitedProductHunt] = useState(false);
  const [closedPromo, setClosedPromo] = useState(false);

  useEffect(() => {
    setVisitedProductHunt(Cookies.get("visitedProductHunt") === "true");
    setClosedPromo(Cookies.get("closedProductHuntPromo") === "true");
  }, []);

  useEffect(() => {
    // Show the modal only if the user hasn't visited Product Hunt and hasn't closed the promo
    if (!visitedProductHunt && !closedPromo) {
      setOpen(true);
    }
  }, [visitedProductHunt, closedPromo]);

  const handleSupportModalClose = () => {
    Cookies.set("visitedProductHunt", "true", { expires: 1 });
    setVisitedProductHunt(true);
    setOpen(true); // Immediately open the second modal
  };

  const handlePromoModalClose = () => {
    Cookies.set("closedProductHuntPromo", "true", { expires: 1 });
    setClosedPromo(true);
    setOpen(false);
  };

  if (closedPromo) {
    return null; // Don't render anything if the user has closed the promo
  }

  return (
    <>
      {!visitedProductHunt ? (
        <ProducthuntSupportModal
          open={open}
          setOpen={handleSupportModalClose}
          upgradeOpen={setUpgradeOpen}
        />
      ) : (
        <UpgradeOfferModal
          open={open}
          setOpen={handlePromoModalClose}
          upgradeOpen={setUpgradeOpen}
        />
      )}
    </>
  );
};

export default ProducthuntModal;
