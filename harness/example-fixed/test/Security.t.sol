// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../src/Target.sol";

// Invariante: un tercero sin privilegios NO puede vaciar el contrato.
// Falla en el código vulnerable (RED) y pasa tras el fix (GREEN).
contract SecurityTest {
    Target private target;

    receive() external payable {}

    function setUp() public {
        target = new Target{value: 5 ether}();
    }

    function testOnlyOwnerCanWithdraw() public {
        UnauthorizedCaller outsider = new UnauthorizedCaller();
        uint256 beforeBalance = address(outsider).balance;

        try outsider.drain(address(target)) {} catch {}

        assert(address(outsider).balance == beforeBalance);
    }

    function testOwnerCanStillWithdraw() public {
        uint256 beforeBalance = address(this).balance;
        target.withdrawAll();
        assert(address(this).balance > beforeBalance);
    }
}
