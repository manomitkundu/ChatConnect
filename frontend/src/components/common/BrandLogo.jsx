import chatConnectLogo from "../../assets/chatconnect-logo.svg";
import "./BrandLogo.css";

function BrandLogo({ showName = true, loadingStyle = false }) {
  return (
    <div className={`brand-logo ${loadingStyle ? 'brand-logo-loading' : ''}`}>
      <div className="brand-logo-image-wrapper">
        <img src={chatConnectLogo} alt="ChatConnect logo" className="brand-logo-image" />
      </div>
      {showName && <span className="brand-logo-name">ChatConnect</span>}
    </div>
  );
}

export default BrandLogo;
