import CryptoKit
import Foundation
import LocalAuthentication
import Security

private struct VaultKeyReference: Codable {
    let sealedKey: Data
    let peerPublicKey: Data
}

@_cdecl("anno_vault_enclave_secret")
public func annoVaultEnclaveSecret(
    _ path: UnsafePointer<CChar>,
    _ create: Bool,
    _ contextPointer: UnsafeRawPointer
) -> UnsafeMutableRawPointer? {
    let context = Unmanaged<LAContext>.fromOpaque(contextPointer).takeUnretainedValue()
    let location = URL(fileURLWithPath: String(cString: path))
    do {
        let privateKey: SecureEnclave.P256.KeyAgreement.PrivateKey
        let peerKey: P256.KeyAgreement.PublicKey
        let newReference: VaultKeyReference?
        if let data = try? Data(contentsOf: location) {
            let reference = try JSONDecoder().decode(VaultKeyReference.self, from: data)
            privateKey = try SecureEnclave.P256.KeyAgreement.PrivateKey(
                dataRepresentation: reference.sealedKey, authenticationContext: context
            )
            peerKey = try P256.KeyAgreement.PublicKey(x963Representation: reference.peerPublicKey)
            newReference = nil
        } else {
            guard create, SecureEnclave.isAvailable, !FileManager.default.fileExists(atPath: location.path),
                  let access = SecAccessControlCreateWithFlags(
                    nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], nil
                  ) else { return nil }
            privateKey = try SecureEnclave.P256.KeyAgreement.PrivateKey(
                accessControl: access, authenticationContext: context
            )
            peerKey = P256.KeyAgreement.PrivateKey().publicKey
            newReference = VaultKeyReference(sealedKey: privateKey.dataRepresentation, peerPublicKey: peerKey.x963Representation)
        }

        let shared = try privateKey.sharedSecretFromKeyAgreement(with: peerKey)
        let key = shared.hkdfDerivedSymmetricKey(
            using: SHA256.self, salt: Data("Anno local password vault v1".utf8),
            sharedInfo: Data(), outputByteCount: 32
        )
        if let reference = newReference {
            try FileManager.default.createDirectory(at: location.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(reference).write(to: location, options: .withoutOverwriting)
        }
        let secret = key.withUnsafeBytes { NSData(bytes: $0.baseAddress, length: $0.count) }
        return Unmanaged.passRetained(secret).toOpaque()
    } catch {
        return nil
    }
}
