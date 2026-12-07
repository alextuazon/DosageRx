import XCTest
@testable import DoseEngine

final class DrugSearchTests: XCTestCase {
    var drugs: [Drug]!
    override func setUpWithError() throws { drugs = try Fixture.file().drugs }

    func ids(_ q: String) -> [String] { DrugSearch.search(q, in: drugs).map(\.drug.id) }
    func first(_ q: String) -> String? { ids(q).first }

    func testEmptyQueryListsAllAlphabetically() {
        let all = ids("")
        XCTAssertEqual(all.count, 9)
        XCTAssertEqual(all.first, "amoxicillin")
    }

    func testPartialGenericName() {
        XCTAssertEqual(first("amox"), "amoxicillin")
        XCTAssertTrue(ids("amox").contains("co-amoxiclav"))
        XCTAssertEqual(first("para"), "paracetamol")
        XCTAssertEqual(first("CETI"), "cetirizine")
    }

    func testTypos() {
        XCTAssertEqual(first("amoxicilin"), "amoxicillin")
        XCTAssertEqual(first("paracetamo"), "paracetamol")
        XCTAssertEqual(first("parcetamol"), "paracetamol")
        XCTAssertEqual(first("cetrizine"), "cetirizine")
        XCTAssertEqual(first("azithromicin"), "azithromycin")
        XCTAssertEqual(first("ibuprophen"), "ibuprofen")
        XCTAssertEqual(first("zitromax"), "azithromycin")   // brand typo
    }

    func testGenericRanksAboveBrand() {
        let hits = DrugSearch.search("amox", in: drugs)
        XCTAssertEqual(hits.first?.matchedBy, .generic)
    }

    func testBrandAndSynonymMatches() {
        let bio = DrugSearch.search("biogesic", in: drugs).first
        XCTAssertEqual(bio?.drug.id, "paracetamol")
        XCTAssertEqual(bio?.matchedBy, .brand)
        XCTAssertEqual(first("augmentin"), "co-amoxiclav")
        XCTAssertEqual(first("acetaminophen"), "paracetamol")
        XCTAssertEqual(first("clavulanate"), "co-amoxiclav")
    }

    func testNoMatch() {
        XCTAssertEqual(ids("xyzzy"), [])
        XCTAssertEqual(ids("zz"), [])
    }

    func testNormalize() {
        XCTAssertEqual(DrugSearch.normalize("  Co-Amoxiclav (Amoxicillin + Clavulanic Acid) "), "co amoxiclav amoxicillin clavulanic acid")
    }
}
