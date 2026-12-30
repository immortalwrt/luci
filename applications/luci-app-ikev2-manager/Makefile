# SPDX-License-Identifier: MIT
include $(TOPDIR)/rules.mk

PKG_VERSION:=4.0.2
PKG_RELEASE:=7
PKG_LICENSE:=MIT

LUCI_TITLE:=IPsec VPN Manager
LUCI_MAINTAINER:=Lisiimage <lisiimage@gmail.com>
LUCI_URL:=https://github.com/lisiimage/openwrt-ipsec-vpn-manager
LUCI_DEPENDS:=+ikev2-manager-core +firewall4 +luci-base +rpcd \
    +ucode +ucode-mod-fs +jsonfilter \
    +strongswan +strongswan-swanctl +xl2tpd +ppp-mod-pppol2tp \
    +kmod-ipsec +kmod-ppp +kmod-nft-xfrm +kmod-crypto-cbc +kmod-crypto-sha256 \
    +kmod-crypto-authenc +kmod-crypto-sha1 +kmod-crypto-hmac \
    +strongswan-mod-xauth-generic +strongswan-mod-attr +strongswan-mod-sha1 \
    +strongswan-mod-md5 +kmod-ipsec4 +kmod-crypto-gcm \
    +strongswan-charon +strongswan-mod-hmac +strongswan-mod-kdf \
    +strongswan-mod-sha2 +strongswan-mod-constraints +strongswan-mod-gcm \
    +strongswan-mod-aes +strongswan-mod-random +strongswan-mod-pkcs1 \
    +strongswan-mod-kernel-netlink +strongswan-mod-socket-default +strongswan-mod-x509 \
    +strongswan-mod-pem +strongswan-mod-openssl +strongswan-mod-pkcs8 \
    +strongswan-mod-revocation
LUCI_EXTRA_DEPENDS:=ikev2-manager-core (>=$(PKG_VERSION)-r$(PKG_RELEASE))

define Package/luci-app-ikev2-manager/preinst
#!/bin/sh
[ -z "$${IPKG_INSTROOT}" ] && [ "$${IPKG_NO_SCRIPT}" != 1 ] || exit 0
mkdir -p /var/run/ike-manager-installing
endef

define Package/luci-app-ikev2-manager/postinst
#!/bin/sh
[ -z "$${IPKG_INSTROOT}" ] && [ "$${IPKG_NO_SCRIPT}" != 1 ] || exit 0
/usr/libexec/ike-manager/package install
endef

define Package/luci-app-ikev2-manager/prerm
#!/bin/sh
[ -z "$${IPKG_INSTROOT}" ] && [ "$${IPKG_NO_SCRIPT}" != 1 ] || exit 0
[ "$${PKG_UPGRADE}" != 1 ] || exit 0
/usr/libexec/ike-manager/package remove
endef

define Package/luci-app-ikev2-manager/postrm
#!/bin/sh
[ -z "$${IPKG_INSTROOT}" ] && [ "$${IPKG_NO_SCRIPT}" != 1 ] || exit 0
[ "$${PKG_UPGRADE}" != 1 ] || exit 0
rmdir /var/run/ike-manager-installing 2>/dev/null || :
rm -f /tmp/luci-indexcache*
[ ! -x /etc/init.d/rpcd ] || /etc/init.d/rpcd restart
endef

include ../../luci.mk

# call BuildPackage - OpenWrt buildroot signature
